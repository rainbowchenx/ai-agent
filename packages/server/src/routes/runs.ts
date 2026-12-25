import type { FastifyInstance } from "fastify";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Models } from "@earendil-works/pi-ai";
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

  await startRun(socket, parsed, deps, socketRuns);
}

function newlyProducedMessages(
  prior: AgentMessage[],
  resultMessages: AgentMessage[],
): AgentMessage[] {
  // Pi Agent 1.11.0 unshifts a system message when the transcript does not
  // already start with one. JSONL `prior` has no system prefix, so the
  // returned transcript is `[system, ...prior, user, ...this-turn]`.
  const systemPrefix =
    resultMessages[0]?.role === "system" && prior[0]?.role !== "system" ? 1 : 0;
  const produced = resultMessages.slice(systemPrefix + prior.length);
  const withoutPromptUser =
    produced[0]?.role === "user" ? produced.slice(1) : produced;
  return withoutPromptUser.filter(
    (message) => message.role === "assistant" || message.role === "toolResult",
  );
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

    const { traceId } = await deps.tracePort.startTrace({
      runId,
      sessionId: request.sessionId,
    });
    const recorder = createRunTraceRecorder(deps.tracePort);

    try {
      const controller = deps.hub.create(runId);
      socketRuns.add(runId);

      const prior = await deps.sessionStore.getMessages(request.sessionId);
      await deps.sessionStore.appendMessages(request.sessionId, [
        {
          role: "user",
          content: request.content,
          timestamp: Date.now(),
        },
      ]);

      const runtime = assembleRuntime({
        config: deps.getConfig(),
        workspaceRoot: deps.workspaceRoot,
        models: deps.models,
        generalMcp: deps.generalMcp,
      });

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
      let pendingEnd: Extract<RunEvent, { type: "run_end" }> | undefined;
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
        signal: controller.signal,
        onEvent: (event: RunEvent) => {
          if (event.type === "run_end") {
            pendingEnd = event;
            return;
          }
          recorder.onEvent(event);
          send(socket, event);
        },
      });

      const newMessages = dropUnpairedToolCalls(
        newlyProducedMessages(prior, result.messages),
        [...prior, ...result.messages],
      );
      await deps.sessionStore.appendMessages(request.sessionId, newMessages);

      if (pendingEnd) {
        recorder.onEvent(pendingEnd);
        await recorder.flush();
        send(socket, pendingEnd);
      } else {
        await recorder.flush();
      }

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
      recorder.onEvent({ type: "error", runId, message });
      recorder.onEvent({ type: "run_end", runId, reason: "error" });
      await recorder.flush().catch(() => undefined);
      send(socket, { type: "error", runId, message });
      send(socket, { type: "run_end", runId, reason: "error" });
    } finally {
      deps.hub.forget(runId);
      socketRuns.delete(runId);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    send(socket, { type: "error", runId, message });
    send(socket, { type: "run_end", runId, reason: "error" });
  }
}

function send(socket: WsSocket, event: RunEvent): void {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(event));
  }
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

function isWsClientMessage(value: unknown): value is WsClientMessage {
  if (!value || typeof value !== "object") {
    return false;
  }
  const message = value as Record<string, unknown>;
  if (message.type === "run") {
    return (
      typeof message.sessionId === "string" &&
      typeof message.content === "string"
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
  return false;
}
