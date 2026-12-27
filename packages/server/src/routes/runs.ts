import type { FastifyInstance } from "fastify";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { contentText, type Models } from "@earendil-works/pi-ai";
import type {
  AppConfig,
  RunEvent,
  StopRunResponse,
  WsClientMessage,
} from "@agent2026/shared";
import { assembleRuntime } from "../assemble/runtime.js";
import type { MemoryConsolidator } from "../memory/consolidator.js";
import type { MemoryRecaller } from "../memory/recaller.js";
import type { PermissionBroker } from "../permissions/permission-broker.js";
import type { GeneralMcpSupervisor } from "../pi/general-mcp-supervisor.js";
import {
  isSafeSessionId,
  type JsonlPiSessionStore,
} from "../pi/jsonl-session-store.js";
import { parseModelRef } from "../pi/complete-text.js";
import {
  assertRunnablePayload,
  toPiUserMessage,
} from "../pi/image-attachment.js";
import { projectPiMessageForDistill } from "../pi/project-message.js";
import { runPiSession } from "../pi/run-session.js";
import { dropUnpairedToolCalls } from "../pi/sanitize-messages.js";
import type { SqliteTracePort } from "../store/sqlite-trace-port.js";
import { createRunTraceRecorder } from "../trace/run-trace-recorder.js";
import type { RunHub } from "../ws/run-hub.js";
import { SESSION_MIGRATION_FAILED_MESSAGE } from "./session-migration-guard.js";

export type RunRouteDeps = {
  getConfig: () => AppConfig;
  sessionStore: JsonlPiSessionStore;
  tracePort: SqliteTracePort;
  hub: RunHub;
  permissionBroker: PermissionBroker;
  models: Models;
  workspaceRoot: string;
  migrationFailed?: boolean;
  generalMcp?: GeneralMcpSupervisor;
  memory?: MemoryConsolidator;
  memoryRecaller?: MemoryRecaller;
};

type WsSocket = {
  readyState: number;
  OPEN: number;
  send: (data: string) => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
};

export function registerRunRoutes(
  app: FastifyInstance,
  deps: RunRouteDeps,
): void {
  app.post<{ Params: { runId: string } }>(
    "/runs/:runId/stop",
    async (request, reply): Promise<StopRunResponse | undefined> => {
      const aborted = deps.hub.abort(request.params.runId);
      if (!aborted) {
        await reply.code(404).send({ error: "not_found" });
        return;
      }
      deps.permissionBroker.cancelRun(request.params.runId);
      return { ok: true };
    },
  );

  app.get("/ws", { websocket: true }, (socket) => {
    const ws = socket as unknown as WsSocket;
    const socketRuns = new Set<string>();

    ws.on("close", () => {
      for (const runId of socketRuns) {
        deps.hub.abort(runId);
        deps.permissionBroker.cancelRun(runId);
      }
    });

    ws.on("message", (raw) => {
      void handleClientMessage(ws, raw, deps, socketRuns).catch((err) => {
        const runId = crypto.randomUUID();
        const message = err instanceof Error ? err.message : String(err);
        send(ws, { type: "error", runId, message });
        send(ws, { type: "run_end", runId, reason: "error" });
      });
    });
  });
}

async function handleClientMessage(
  socket: WsSocket,
  raw: unknown,
  deps: RunRouteDeps,
  socketRuns: Set<string>,
): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawToString(raw));
  } catch {
    const runId = crypto.randomUUID();
    send(socket, { type: "error", runId, message: "invalid json" });
    send(socket, { type: "run_end", runId, reason: "error" });
    return;
  }

  if (!isWsClientMessage(parsed)) {
    const runId = crypto.randomUUID();
    send(socket, { type: "error", runId, message: "invalid message" });
    send(socket, { type: "run_end", runId, reason: "error" });
    return;
  }

  if (parsed.type === "permission_response") {
    const scope =
      parsed.allow === false
        ? "once"
        : parsed.scope === "session"
          ? "session"
          : "once";
    deps.permissionBroker.respond({
      requestId: parsed.requestId,
      allow: parsed.allow,
      scope,
    });
    return;
  }

  if (parsed.type === "steer" || parsed.type === "follow_up") {
    await handleQueuedMessage(socket, parsed, deps);
    return;
  }

  await startRun(socket, parsed, deps, socketRuns);
}

function stripSystemPrefix(
  prior: AgentMessage[],
  resultMessages: AgentMessage[],
): AgentMessage[] {
  // Pi Agent 1.11.0 unshifts a system message when the transcript does not
  // already start with one. JSONL `prior` has no system prefix, so the
  // returned transcript is `[system, ...prior, user, ...this-turn]`.
  const systemPrefix =
    resultMessages[0]?.role === "system" && prior[0]?.role !== "system" ? 1 : 0;
  return resultMessages
    .slice(systemPrefix)
    .filter((message) => message.role !== "system");
}

function newlyProducedMessages(
  prior: AgentMessage[],
  resultMessages: AgentMessage[],
): AgentMessage[] {
  const produced = stripSystemPrefix(prior, resultMessages).slice(prior.length);
  const withoutPromptUser =
    produced[0]?.role === "user" ? produced.slice(1) : produced;
  return withoutPromptUser.filter(
    (message) => message.role === "assistant" || message.role === "toolResult",
  );
}

function userMessageKey(message: AgentMessage): string {
  if (message.role !== "user") {
    return "";
  }
  const images = Array.isArray(message.content)
    ? message.content.flatMap((block) =>
        block.type === "image" ? [`${block.mimeType}:${block.data}`] : [],
      )
    : [];
  return JSON.stringify({ text: contentText(message.content), images });
}

function completedSessionMessages(
  prior: AgentMessage[],
  resultMessages: AgentMessage[],
  startUser: AgentMessage,
  persisted: AgentMessage[] = [],
): AgentMessage[] {
  const transcript = stripSystemPrefix(prior, resultMessages);
  let completed =
    transcript.length >= prior.length ? transcript : [...prior, ...transcript];
  const thisTurn = completed.slice(prior.length);
  if (thisTurn[0]?.role !== "user") {
    completed = [...prior, startUser, ...thisTurn];
  }
  const consumedUsers = completed
    .slice(prior.length)
    .filter((message) => message.role === "user");
  const persistedUsers = persisted
    .slice(prior.length)
    .filter((message) => message.role === "user");
  const unmatched: AgentMessage[] = [];
  for (const user of persistedUsers) {
    const index = consumedUsers.findIndex(
      (candidate) => userMessageKey(candidate) === userMessageKey(user),
    );
    if (index >= 0) {
      consumedUsers.splice(index, 1);
    } else {
      unmatched.push(user);
    }
  }
  return dropUnpairedToolCalls([...completed, ...unmatched], [
    ...completed,
    ...unmatched,
  ]);
}

async function startRun(
  socket: WsSocket,
  request: Extract<WsClientMessage, { type: "run" }>,
  deps: RunRouteDeps,
  socketRuns: Set<string>,
): Promise<void> {
  const runId = crypto.randomUUID();
  if (deps.migrationFailed) {
    send(socket, {
      type: "error",
      runId,
      message: SESSION_MIGRATION_FAILED_MESSAGE,
    });
    send(socket, { type: "run_end", runId, reason: "error" });
    return;
  }

  if (!isSafeSessionId(request.sessionId)) {
    send(socket, {
      type: "error",
      runId,
      message: `Invalid session id: ${request.sessionId}`,
    });
    send(socket, { type: "run_end", runId, reason: "error" });
    return;
  }

  try {
    const session = await deps.sessionStore.get(request.sessionId);
    if (!session) {
      send(socket, {
        type: "error",
        runId,
        message: `Session not found: ${request.sessionId}`,
      });
      send(socket, { type: "run_end", runId, reason: "error" });
      return;
    }

    let images: ReturnType<typeof assertRunnablePayload>;
    let runtime: ReturnType<typeof assembleRuntime>;
    let thinkingLevel: import("@agent2026/shared").ThinkingLevel;
    try {
      images = assertRunnablePayload(request.content, request.images);
      runtime = assembleRuntime({
        config: deps.getConfig(),
        workspaceRoot: deps.workspaceRoot,
        models: deps.models,
        generalMcp: deps.generalMcp,
      });
      const { provider, id } = parseModelRef(runtime.modelRef);
      const model = runtime.models.getModel(provider, id);
      if (!model) {
        throw new Error(`Unknown model: ${runtime.modelRef}`);
      }
      thinkingLevel = request.thinkingLevel ?? runtime.thinkingLevel;
      if (thinkingLevel !== "off" && model.reasoning !== true) {
        throw new Error("当前模型不支持该思考强度");
      }
      if (images.length > 0 && !model.input.includes("image")) {
        throw new Error("当前模型不支持图片输入");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      send(socket, { type: "error", runId, message });
      send(socket, { type: "run_end", runId, reason: "error" });
      return;
    }

    const controller = deps.hub.reserve(runId, request.sessionId);
    if (!controller) {
      send(socket, {
        type: "error",
        runId,
        message: "当前会话已有进行中的运行",
      });
      return;
    }
    socketRuns.add(runId);

    let pendingEnd: Extract<RunEvent, { type: "run_end" }> | undefined;
    let recorder: ReturnType<typeof createRunTraceRecorder> | undefined;

    try {
      const { traceId } = await deps.tracePort.startTrace({
        runId,
        sessionId: request.sessionId,
      });
      recorder = createRunTraceRecorder(deps.tracePort);

      const prior = await deps.sessionStore.getMessages(request.sessionId);
      const startUser = toPiUserMessage(request.content, images);
      await deps.sessionStore.appendMessages(request.sessionId, [startUser]);

      let recallBlock = "";
      if (deps.memoryRecaller) {
        try {
          recallBlock = await deps.memoryRecaller.resolveForRun({
            sessionId: request.sessionId,
            userText: request.content,
            runId,
          });
        } catch (err) {
          console.warn(
            "[memory-recall] resolve failed:",
            err instanceof Error ? err.message : err,
          );
        }
      }

      const systemContent = [runtime.systemPrompt, recallBlock]
        .filter((part) => typeof part === "string" && part.trim().length > 0)
        .join("\n\n");

      const sessionId = request.sessionId;
      const result = await runPiSession({
        models: runtime.models,
        modelRef: runtime.modelRef,
        systemPrompt: systemContent,
        messages: prior,
        userText: request.content,
        tools: runtime.tools,
        permissions: runtime.permissions,
        broker: deps.permissionBroker,
        sessionId,
        runId,
        traceId,
        maxTurns: runtime.maxTurns,
        maxToolCalls: runtime.maxToolCalls,
        images,
        thinkingLevel,
        signal: controller.signal,
        onAgent: (agent) => {
          deps.hub.attachAgent(runId, agent);
        },
        isInterjectionIdle: () => deps.hub.isInterjectionIdle(runId),
        waitInterjectionsIdle: () => deps.hub.waitInterjectionsIdle(runId),
        onQueueClosed: () => {
          deps.hub.closeQueue(runId);
        },
        onEvent: (event: RunEvent) => {
          if (event.type === "run_end") {
            pendingEnd = event;
            return;
          }
          recorder.onEvent(event);
          send(socket, event);
        },
      });

      deps.hub.closeQueue(runId);
      await deps.hub.waitInterjectionsIdle(runId);
      await deps.hub.waitInterjectionTurn(runId);

      const persisted = await deps.sessionStore.getMessages(request.sessionId);
      const completed = completedSessionMessages(
        prior,
        result.messages,
        startUser,
        persisted,
      );
      await deps.sessionStore.replaceMessages(request.sessionId, completed);
      const newMessages = dropUnpairedToolCalls(
        newlyProducedMessages(prior, result.messages),
        completed,
      );

      if (pendingEnd) {
        recorder.onEvent(pendingEnd);
      }
      await recorder.flush();

      if (pendingEnd?.reason === "completed" && deps.memory) {
        try {
          const distillMessages = [
            { role: "user", content: request.content },
            ...newMessages
              .map(projectPiMessageForDistill)
              .filter((m): m is NonNullable<typeof m> => m !== undefined),
          ];
          deps.memory.enqueue({
            runId,
            sessionId: request.sessionId,
            traceId,
            messages: distillMessages,
          });
        } catch (err) {
          console.warn(
            "[memory] enqueue failed:",
            err instanceof Error ? err.message : err,
          );
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      pendingEnd = { type: "run_end", runId, reason: "error" };
      if (recorder) {
        recorder.onEvent({ type: "error", runId, message });
        recorder.onEvent(pendingEnd);
        await recorder.flush().catch(() => undefined);
      }
      send(socket, { type: "error", runId, message });
    } finally {
      await releaseLiveRunSlot(deps, runId, socketRuns);
    }

    if (pendingEnd) {
      send(socket, pendingEnd);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    send(socket, { type: "error", runId, message });
    if (socketRuns.has(runId)) {
      await releaseLiveRunSlot(deps, runId, socketRuns);
    }
    send(socket, { type: "run_end", runId, reason: "error" });
  }
}

function send(socket: WsSocket, event: RunEvent): void {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(event));
  }
}

async function releaseLiveRunSlot(
  deps: RunRouteDeps,
  runId: string,
  socketRuns: Set<string>,
): Promise<void> {
  deps.hub.closeQueue(runId);
  await deps.hub.waitInterjectionsIdle(runId);
  await deps.hub.waitInterjectionTurn(runId);
  deps.hub.forget(runId);
  socketRuns.delete(runId);
}

function rawToString(raw: unknown): string {
  if (typeof raw === "string") {
    return raw;
  }
  if (Buffer.isBuffer(raw)) {
    return raw.toString("utf8");
  }
  if (raw instanceof ArrayBuffer) {
    return Buffer.from(raw).toString("utf8");
  }
  if (Array.isArray(raw)) {
    return Buffer.concat(raw as Buffer[]).toString("utf8");
  }
  return String(raw);
}

const WS_THINKING_LEVELS = new Set([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

function isWsClientMessage(value: unknown): value is WsClientMessage {
  if (!value || typeof value !== "object") {
    return false;
  }
  const message = value as Record<string, unknown>;
  if (message.type === "run") {
    const thinkingOk =
      message.thinkingLevel === undefined ||
      (typeof message.thinkingLevel === "string" &&
        WS_THINKING_LEVELS.has(message.thinkingLevel));
    return (
      typeof message.sessionId === "string" &&
      typeof message.content === "string" &&
      thinkingOk
    );
  }
  if (message.type === "permission_response") {
    const scopeOk =
      message.scope === undefined ||
      message.scope === "once" ||
      message.scope === "session";
    return (
      typeof message.requestId === "string" &&
      typeof message.allow === "boolean" &&
      scopeOk
    );
  }
  if (message.type === "steer" || message.type === "follow_up") {
    return (
      typeof message.sessionId === "string" &&
      typeof message.runId === "string" &&
      typeof message.content === "string"
    );
  }
  return false;
}

async function handleQueuedMessage(
  socket: WsSocket,
  request: Extract<WsClientMessage, { type: "steer" | "follow_up" }>,
  deps: RunRouteDeps,
): Promise<void> {
  const reject = (message: string): void => {
    send(socket, {
      type: "interjection_rejected",
      runId: request.runId,
      message,
    });
    send(socket, {
      type: "error",
      runId: request.runId,
      message,
    });
  };

  if (!deps.hub.canAcceptInterjection(request.runId, request.sessionId)) {
    reject("当前没有可插话的运行");
    return;
  }

  const live = deps.hub.getLiveRun(request.runId);
  const agent = live?.agent;
  if (!live || !agent) {
    reject("当前没有可插话的运行");
    return;
  }

  try {
    await deps.hub.withInterjection(request.runId, async () => {
      if (!deps.hub.canAcceptInterjection(request.runId, request.sessionId)) {
        reject("当前没有可插话的运行");
        return;
      }

      try {
        const images = assertRunnablePayload(request.content, request.images);
        if (images.length > 0 && !agent.state.model.input.includes("image")) {
          throw new Error("当前模型不支持图片输入");
        }

        if (!deps.hub.canAcceptInterjection(request.runId, request.sessionId)) {
          reject("当前没有可插话的运行");
          return;
        }

        const message = toPiUserMessage(request.content, images);
        const [messageLineId] = await deps.sessionStore.appendMessages(
          request.sessionId,
          [message],
        );
        if (!messageLineId) {
          throw new Error("Failed to persist interjection message");
        }

        const stillLive = deps.hub.getLiveRun(request.runId);
        const stillAgent = stillLive?.agent;
        if (
          !deps.hub.canAcceptInterjection(request.runId, request.sessionId) ||
          stillAgent !== agent
        ) {
          await deps.sessionStore.removeMessageById(
            request.sessionId,
            messageLineId,
          );
          reject("当前没有可插话的运行");
          return;
        }
        if (request.type === "steer") {
          stillAgent.steer(message);
        } else {
          stillAgent.followUp(message);
        }
        send(socket, {
          type: "interjection_accepted",
          runId: request.runId,
        });
      } catch (err) {
        reject(err instanceof Error ? err.message : String(err));
      }
    });
  } catch (err) {
    reject(err instanceof Error ? err.message : String(err));
  }
}
