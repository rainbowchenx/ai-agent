import type { FastifyInstance } from "fastify";
import type { Agent, AgentMessage } from "@earendil-works/pi-agent-core";
import { contentText, type Models } from "@earendil-works/pi-ai";
import type {
  AppConfig,
  RunEvent,
  StopRunResponse,
  WsClientMessage,
} from "@agent2026/shared";
import {
  looksLikeCompareRequest,
  missingCompareTools,
} from "@agent2026/shared";

import { assembleRuntime } from "../assemble/runtime.js";
import { expandUserText } from "../packages/expand-user-text.js";
import { createReadSkillTool } from "../packages/read-skill-tool.js";
import type { MemoryConsolidator } from "../memory/consolidator.js";
import type { MemoryRecaller } from "../memory/recaller.js";
import type { AskUserBroker } from "../permissions/ask-user-broker.js";
import type { PermissionBroker } from "../permissions/permission-broker.js";
import type { GeneralMcpSupervisor } from "../pi/general-mcp-supervisor.js";
import {
  isSafeSessionId,
  type JsonlPiSessionStore,
  type PiSessionRecord,
} from "../pi/jsonl-session-store.js";
import { completeText, parseModelRef } from "../pi/complete-text.js";
import { modelSupportsThinkingLevel } from "../pi/model-capabilities.js";
import {
  assertRunnablePayload,
  toPiUserMessage,
} from "../pi/image-attachment.js";
import { projectPiMessageForDistill } from "../pi/project-message.js";
import {
  createRunQueue,
  observeAgentQueues,
  rebuildAgentQueue,
} from "../pi/run-queue.js";
import { runPiSession } from "../pi/run-session.js";
import { shouldDistillRun } from "../pi/task-outcome.js";
import {
  COMPACT_NOTICE,
  compactIfNeeded,
  readCompactState,
  trimContinueTail,
} from "../pi/session-compact.js";
import { dropUnpairedToolCalls } from "../pi/sanitize-messages.js";
import type { SqliteTracePort } from "../store/sqlite-trace-port.js";
import { createRunTraceRecorder } from "../trace/run-trace-recorder.js";
import type { RunHub } from "../ws/run-hub.js";
import { SESSION_MIGRATION_FAILED_MESSAGE } from "./session-migration-guard.js";
import { resolveSessionWorkspace } from "../workspace/resolve-session-workspace.js";
import type { WorkspaceTrustStore } from "../workspace/workspace-trust.js";
import { classifyFailure } from "../run/failure-hints.js";
import { redactSecrets } from "../privacy/redact.js";
import {
  applyUserConstraint,
  clearInterrupt,
  formatTaskConstraints,
  readTaskState,
  writeInterrupt,
  writeTaskState,
} from "../session/task-store.js";
import { RequestLedger } from "../ws/request-ledger.js";
import { collectSessionEvidence } from "../evidence/session-evidence.js";
import { projectPiMessageRow } from "../pi/project-message.js";

export type RunRouteDeps = {
  getConfig: () => AppConfig;
  sessionStore: JsonlPiSessionStore;
  tracePort: SqliteTracePort;
  hub: RunHub;
  permissionBroker: PermissionBroker;
  askUserBroker: AskUserBroker;
  models: Models;
  workspaceRoot: string;
  trust?: WorkspaceTrustStore;
  requireTrust?: boolean;
  migrationFailed?: boolean;
  generalMcp?: GeneralMcpSupervisor;
  packageStore?: import("../packages/store.js").PackageStore;
  memory?: MemoryConsolidator;
  memoryRecaller?: MemoryRecaller;
  requestLedger?: RequestLedger;
};

type WsSocket = {
  readyState: number;
  OPEN: number;
  send: (data: string) => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
};

const pendingSidecarWrites = new Set<Promise<void>>();

export async function flushSidecarWrites(): Promise<void> {
  await Promise.allSettled([...pendingSidecarWrites]);
}

function trackSidecarWrite(task: Promise<void>): void {
  pendingSidecarWrites.add(task);
  void task.finally(() => {
    pendingSidecarWrites.delete(task);
  });
}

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
      deps.askUserBroker.cancelRun(request.params.runId);
      return { ok: true };
    },
  );

  app.get("/ws", { websocket: true }, (socket) => {
    const ws = socket as unknown as WsSocket;
    const socketRuns = new Set<string>();

    ws.on("close", () => {
      for (const runId of socketRuns) {
        const live = deps.hub.getLiveRun(runId);
        if (live?.sessionId) {
          trackSidecarWrite(
            persistInterrupt(deps, live.sessionId, runId, "disconnected"),
          );
        }
        deps.hub.abort(runId);
        deps.permissionBroker.cancelRun(runId);
        deps.askUserBroker.cancelRun(runId);
      }
    });

    ws.on("message", (raw) => {
      void handleClientMessage(ws, raw, deps, socketRuns).catch((err) => {
        const runId = crypto.randomUUID();
        const message = err instanceof Error ? err.message : String(err);
        send(ws, { type: "error", runId, message });
        send(ws, errorRunEnd(runId));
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
    send(socket, errorRunEnd(runId));
    return;
  }

  if (!isWsClientMessage(parsed)) {
    const runId = crypto.randomUUID();
    send(socket, { type: "error", runId, message: "invalid message" });
    send(socket, errorRunEnd(runId));
    return;
  }

  if (parsed.type === "user_answer") {
    deps.askUserBroker.respond({
      requestId: parsed.requestId,
      answer: parsed.answer,
    });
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
    if (rejectDuplicate(socket, parsed.requestId, parsed.sessionId, deps)) {
      return;
    }
    await rememberConstraint(deps, parsed.sessionId, parsed.content);
    await handleQueuedMessage(socket, parsed, deps);
    deps.requestLedger?.finish(parsed.requestId, "completed");
    return;
  }

  if (parsed.type === "queue_withdraw") {
    if (rejectDuplicate(socket, parsed.requestId, parsed.sessionId, deps)) {
      return;
    }
    await handleQueueWithdraw(socket, parsed, deps);
    deps.requestLedger?.finish(parsed.requestId, "completed");
    return;
  }

  if (parsed.type === "continue") {
    if (rejectDuplicate(socket, parsed.requestId, parsed.sessionId, deps)) {
      return;
    }
    await startContinue(socket, parsed, deps, socketRuns);
    return;
  }

  if (rejectDuplicate(socket, parsed.requestId, parsed.sessionId, deps)) {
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
  return [...completed, ...unmatched];
}

function isSummaryMessage(message: AgentMessage): boolean {
  return (
    message.role === "user" &&
    contentText(message.content).startsWith("先前对话摘要：")
  );
}

function withoutSummary(messages: AgentMessage[]): AgentMessage[] {
  return messages[0] && isSummaryMessage(messages[0])
    ? messages.slice(1)
    : messages;
}

function replaceAgentMessages(agent: Agent, messages: AgentMessage[]): void {
  const system = agent.state.messages.filter((message) => message.role === "system");
  agent.state.messages = [...system, ...messages];
}

function producedAfter(
  modelPrior: AgentMessage[],
  resultMessages: AgentMessage[],
): AgentMessage[] {
  return stripSystemPrefix(modelPrior, resultMessages).slice(modelPrior.length);
}

function mergeContinueMessages(
  jsonl: AgentMessage[],
  modelPrior: AgentMessage[],
  resultMessages: AgentMessage[],
  droppedFailed?: AgentMessage,
): AgentMessage[] {
  const produced = producedAfter(modelPrior, resultMessages);
  const extras = produced.filter(
    (message) => message.role === "assistant" || message.role === "toolResult",
  );
  return [...jsonl, ...extras];
}

async function persistCompletedMessages(input: {
  sessionStore: JsonlPiSessionStore;
  sessionId: string;
  prior: AgentMessage[];
  startUser?: AgentMessage;
  persisted: AgentMessage[];
  modelPrior: AgentMessage[];
  resultMessages: AgentMessage[];
  mode: "prompt" | "continue";
  droppedFailed?: AgentMessage;
}): Promise<AgentMessage[]> {
  const compact = await readCompactState(
    input.sessionStore.getRootDir(),
    input.sessionId,
  );
  if (input.mode === "continue") {
    return mergeContinueMessages(
      input.persisted,
      input.modelPrior,
      input.resultMessages,
      input.droppedFailed,
    );
  }
  if (!compact) {
    return completedSessionMessages(
      input.prior,
      input.resultMessages,
      input.startUser ?? {
        role: "user",
        content: "",
        timestamp: Date.now(),
      },
      input.persisted,
    );
  }

  const rows = await input.sessionStore.getMessageRows(input.sessionId);
  const keptIndex = rows.findIndex(
    (row) => row.id === compact.keptFromMessageId,
  );
  const prefix =
    keptIndex > 0 ? rows.slice(0, keptIndex).map((row) => row.message) : [];
  const body = withoutSummary(
    stripSystemPrefix(input.modelPrior, input.resultMessages),
  );
  return [...prefix, ...body];
}

async function prepareModelContext(input: {
  deps: RunRouteDeps;
  sessionId: string;
  runId: string;
  modelRef: string;
  contextWindow?: number;
  mode: "prompt" | "continue";
  continueFrom?: "error" | "stopped";
  signal?: AbortSignal;
  onEvent: (event: RunEvent) => void;
}): Promise<AgentMessage[]> {
  const rows = await input.deps.sessionStore.getMessageRows(input.sessionId);
  const compact = await compactIfNeeded({
    rootDir: input.deps.sessionStore.getRootDir(),
    sessionId: input.sessionId,
    rows,
    contextWindow: input.contextWindow,
    dropUnpairedTools: true,
    dropContinueTail: input.continueFrom,
    summarize: (text) =>
      completeText({
        models: input.deps.models,
        modelRef: input.modelRef,
        system:
          "你在压缩较早对话。保留未完成事项、关键结论和用户约束。只输出摘要正文。",
        user: text,
        signal: input.signal,
      }),
  });
  if (compact.compacted) {
    input.onEvent({
      type: "context_compacted",
      runId: input.runId,
      message: COMPACT_NOTICE,
    });
  }
  let messages = compact.messages;
  messages = dropUnpairedToolCalls(messages);
  if (input.mode === "prompt") {
    if (messages.at(-1)?.role === "user") {
      messages = messages.slice(0, -1);
    }
    return messages;
  }
  if (input.continueFrom) {
    messages = trimContinueTail(messages, input.continueFrom);
  }
  const last = messages.at(-1);
  if (!last || (last.role !== "user" && last.role !== "toolResult")) {
    throw new Error("无法从当前会话继续");
  }
  return messages;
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
    send(socket, errorRunEnd(runId));
    deps.requestLedger?.finish(request.requestId, "error", runId);
    return;
  }

  if (!isSafeSessionId(request.sessionId)) {
    send(socket, {
      type: "error",
      runId,
      message: `Invalid session id: ${request.sessionId}`,
    });
    send(socket, errorRunEnd(runId));
    deps.requestLedger?.finish(request.requestId, "error", runId);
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
      send(socket, errorRunEnd(runId));
      deps.requestLedger?.finish(request.requestId, "error", runId);
      return;
    }

    let images: ReturnType<typeof assertRunnablePayload>;
    let runtime: ReturnType<typeof assembleRuntime>;
    let thinkingLevel: import("@agent2026/shared").ThinkingLevel;
    let workspaceRoot = deps.workspaceRoot;
    try {
      images = assertRunnablePayload(request.content, request.images);
      request.content = await expandIncoming(deps, request.content);
      const bound = await resolveBoundRuntime(deps, session, {
        thinkingLevel: request.thinkingLevel,
        compareContent: request.content,
        images,
      });
      runtime = bound.runtime;
      thinkingLevel = bound.thinkingLevel;
      workspaceRoot = bound.workspaceRoot;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      send(socket, { type: "error", runId, message });
      send(socket, errorRunEnd(runId));
      deps.requestLedger?.finish(request.requestId, "error", runId);
      return;
    }

    const controller = deps.hub.reserve(runId, request.sessionId);
    if (!controller) {
      send(socket, {
        type: "error",
        runId,
        message: "当前会话已有进行中的运行",
      });
      deps.requestLedger?.finish(request.requestId, "error", runId);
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
      const { provider, id } = parseModelRef(runtime.modelRef);
      const model = runtime.models.getModel(provider, id);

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

      await rememberConstraint(deps, request.sessionId, request.content);
      const systemContent = await buildSystemPrompt(
        deps,
        runtime.systemPrompt,
        recallBlock,
        request.sessionId,
      );

      const sessionId = request.sessionId;
      deps.packageStore?.bindRunConfirm(async (_sessionId, title, message) => {
        const requestId = crypto.randomUUID();
        const question = message?.trim() ? `${title}\n${message}` : title;
        const event = {
          type: "user_question" as const,
          runId,
          requestId,
          question,
          options: ["是", "否"],
        };
        recorder?.onEvent(event);
        send(socket, event);
        try {
          const answer = await deps.askUserBroker.wait({
            requestId,
            sessionId,
            runId,
          });
          return answer.trim() === "是";
        } catch {
          return false;
        }
      }, sessionId);
      let result;
      try {
      const runResult = await runPiSession({
        models: runtime.models,
        modelRef: runtime.modelRef,
        systemPrompt: systemContent,
        messages: prior,
        userText: request.content,
        afterRunStart: async (agent) => {
          const messages = await prepareModelContext({
            deps,
            sessionId,
            runId,
            modelRef: runtime.modelRef,
            contextWindow: model?.contextWindow,
            mode: "prompt",
            signal: controller.signal,
            onEvent: (event) => {
              recorder?.onEvent(event);
              send(socket, event);
            },
          });
          replaceAgentMessages(agent, messages);
        },
        tools: runtime.tools,
        permissions: runtime.permissions,
        broker: deps.permissionBroker,
        askUserBroker: deps.askUserBroker,
        sessionId,
        runId,
        traceId,
        maxTurns: runtime.maxTurns,
        maxToolCalls: runtime.maxToolCalls,
        timeoutMs: runtime.runTimeoutMs,
        noProgressLimit: runtime.noProgressLimit,
        workspaceRoot,
        images,
        thinkingLevel,
        signal: controller.signal,
        onAgent: (agent) => {
          attachLiveQueue(deps, socket, runId, agent);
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
      result = runResult;
      } finally {
        deps.packageStore?.clearRunConfirm();
      }

      deps.hub.closeQueue(runId);
      await deps.hub.waitInterjectionsIdle(runId);
      await deps.hub.waitInterjectionTurn(runId);

      const persisted = await deps.sessionStore.getMessages(request.sessionId);
      const completed = await persistCompletedMessages({
        sessionStore: deps.sessionStore,
        sessionId: request.sessionId,
        prior,
        startUser,
        persisted,
        modelPrior: result.modelPrior,
        resultMessages: result.messages,
        mode: "prompt",
      });
      await deps.sessionStore.replaceMessages(request.sessionId, completed);
      const newMessages = dropUnpairedToolCalls(
        newlyProducedMessages(prior, result.messages),
        completed,
      );

      if (pendingEnd) {
        recorder.onEvent(pendingEnd);
      }
      await recorder.flush();
      await settleRunState(deps, request.sessionId, pendingEnd, request.requestId);

      if (pendingEnd && shouldDistillRun(pendingEnd) && deps.memory) {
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
      const hint = classifyFailure(message);
      pendingEnd = errorRunEnd(runId, hint.nextStep);
      if (recorder) {
        recorder.onEvent({ type: "error", runId, message, nextStep: hint.nextStep });
        recorder.onEvent(pendingEnd);
        await recorder.flush().catch(() => undefined);
      }
      send(socket, { type: "error", runId, message, nextStep: hint.nextStep });
      await settleRunState(deps, request.sessionId, pendingEnd, request.requestId);
    } finally {
      await releaseLiveRunSlot(deps, runId, socketRuns);
    }

    if (pendingEnd) {
      send(socket, pendingEnd);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const hint = classifyFailure(message);
    send(socket, { type: "error", runId, message, nextStep: hint.nextStep });
    if (socketRuns.has(runId)) {
      await releaseLiveRunSlot(deps, runId, socketRuns);
    }
    send(socket, errorRunEnd(runId, hint.nextStep));
    deps.requestLedger?.finish(request.requestId, "error", runId);
  }
}

async function startContinue(
  socket: WsSocket,
  request: Extract<WsClientMessage, { type: "continue" }>,
  deps: RunRouteDeps,
  socketRuns: Set<string>,
): Promise<void> {
  const runId = crypto.randomUUID();
  const reject = (message: string): void => {
    send(socket, { type: "error", runId, message });
    send(socket, errorRunEnd(runId));
    deps.requestLedger?.finish(request.requestId, "error", runId);
  };

  if (deps.migrationFailed) {
    reject(SESSION_MIGRATION_FAILED_MESSAGE);
    return;
  }
  if (!isSafeSessionId(request.sessionId)) {
    reject(`Invalid session id: ${request.sessionId}`);
    return;
  }

  try {
    const session = await deps.sessionStore.get(request.sessionId);
    if (!session) {
      reject(`Session not found: ${request.sessionId}`);
      return;
    }

    if (deps.hub.findLiveRunBySession(request.sessionId)) {
      send(socket, {
        type: "error",
        runId,
        message: "当前会话已有进行中的运行",
      });
      send(socket, errorRunEnd(runId));
      deps.requestLedger?.finish(request.requestId, "error", runId);
      return;
    }

    const latest = (await deps.tracePort.listRunsBySession(request.sessionId, 1))[0];
    if (latest?.status !== "error" && latest?.status !== "stopped") {
      reject("仅在运行失败或停止后可以继续");
      return;
    }
    const continueFrom = latest.status;

    let runtime: ReturnType<typeof assembleRuntime>;
    let thinkingLevel: import("@agent2026/shared").ThinkingLevel;
    let workspaceRoot = deps.workspaceRoot;
    try {
      const bound = await resolveBoundRuntime(deps, session, {
        thinkingLevel: request.thinkingLevel,
        compareContent: "",
      });
      runtime = bound.runtime;
      thinkingLevel = bound.thinkingLevel;
      workspaceRoot = bound.workspaceRoot;
    } catch (err) {
      reject(err instanceof Error ? err.message : String(err));
      return;
    }

    const rows = await deps.sessionStore.getMessageRows(request.sessionId);
    try {
      assertCompareTools(
        lastUserContent(rows.map((row) => row.message)),
        deps.getConfig(),
      );
    } catch (err) {
      reject(err instanceof Error ? err.message : String(err));
      return;
    }
    const trimmed = trimContinueTail(
      rows.map((row) => row.message),
      continueFrom,
    );
    const tail = trimmed.at(-1);
    const droppedFailed =
      trimmed.length < rows.length ? rows.at(-1)?.message : undefined;
    if (!tail || (tail.role !== "user" && tail.role !== "toolResult")) {
      reject("无法从当前会话继续");
      return;
    }

    const controller = deps.hub.reserve(runId, request.sessionId);
    if (!controller) {
      send(socket, {
        type: "error",
        runId,
        message: "当前会话已有进行中的运行",
      });
      deps.requestLedger?.finish(request.requestId, "error", runId);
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
      const { provider, id } = parseModelRef(runtime.modelRef);
      const model = runtime.models.getModel(provider, id);
      const sessionId = request.sessionId;
      deps.packageStore?.bindRunConfirm(async (_sessionId, title, message) => {
        const requestId = crypto.randomUUID();
        const question = message?.trim() ? `${title}\n${message}` : title;
        const event = {
          type: "user_question" as const,
          runId,
          requestId,
          question,
          options: ["是", "否"],
        };
        recorder.onEvent(event);
        send(socket, event);
        try {
          const answer = await deps.askUserBroker.wait({
            requestId,
            sessionId,
            runId,
          });
          return answer.trim() === "是";
        } catch {
          return false;
        }
      }, sessionId);
      let recallBlock = "";
      if (deps.memoryRecaller) {
        const lastUser = [...prior].reverse().find((message) => message.role === "user");
        try {
          recallBlock = await deps.memoryRecaller.resolveForRun({
            sessionId: request.sessionId,
            userText: lastUser ? contentText(lastUser.content) : "",
            runId,
          });
        } catch (err) {
          console.warn(
            "[memory-recall] resolve failed:",
            err instanceof Error ? err.message : err,
          );
        }
      }
      const systemContent = await buildSystemPrompt(
        deps,
        runtime.systemPrompt,
        recallBlock,
        request.sessionId,
      );
      let result;
      try {
      const runResult = await runPiSession({
        models: runtime.models,
        modelRef: runtime.modelRef,
        systemPrompt: systemContent,
        messages: prior,
        userText: "",
        mode: "continue",
        tools: runtime.tools,
        permissions: runtime.permissions,
        broker: deps.permissionBroker,
        askUserBroker: deps.askUserBroker,
        sessionId,
        runId,
        traceId,
        maxTurns: runtime.maxTurns,
        maxToolCalls: runtime.maxToolCalls,
        timeoutMs: runtime.runTimeoutMs,
        noProgressLimit: runtime.noProgressLimit,
        workspaceRoot,
        thinkingLevel,
        signal: controller.signal,
        afterRunStart: async (agent) => {
          const messages = await prepareModelContext({
            deps,
            sessionId,
            runId,
            modelRef: runtime.modelRef,
            contextWindow: model?.contextWindow,
            mode: "continue",
            continueFrom,
            signal: controller.signal,
            onEvent: (event) => {
              recorder?.onEvent(event);
              send(socket, event);
            },
          });
          replaceAgentMessages(agent, messages);
        },
        onAgent: (agent) => {
          attachLiveQueue(deps, socket, runId, agent);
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
      result = runResult;
      } finally {
        deps.packageStore?.clearRunConfirm();
      }

      deps.hub.closeQueue(runId);
      await deps.hub.waitInterjectionsIdle(runId);
      await deps.hub.waitInterjectionTurn(runId);

      const persisted = await deps.sessionStore.getMessages(request.sessionId);
      const completed = await persistCompletedMessages({
        sessionStore: deps.sessionStore,
        sessionId: request.sessionId,
        prior,
        persisted,
        modelPrior: result.modelPrior,
        resultMessages: result.messages,
        mode: "continue",
        droppedFailed,
      });
      await deps.sessionStore.replaceMessages(request.sessionId, completed);
      const newMessages = dropUnpairedToolCalls(
        producedAfter(result.modelPrior, result.messages).filter(
          (message) =>
            message.role === "assistant" || message.role === "toolResult",
        ),
        completed,
      );

      if (pendingEnd) {
        recorder.onEvent(pendingEnd);
      }
      await recorder.flush();
      await settleRunState(deps, request.sessionId, pendingEnd, request.requestId);

      if (pendingEnd && shouldDistillRun(pendingEnd) && deps.memory) {
        try {
          const distillMessages = newMessages
            .map(projectPiMessageForDistill)
            .filter((m): m is NonNullable<typeof m> => m !== undefined);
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
      const hint = classifyFailure(message);
      pendingEnd = errorRunEnd(runId, hint.nextStep);
      if (recorder) {
        recorder.onEvent({ type: "error", runId, message, nextStep: hint.nextStep });
        recorder.onEvent(pendingEnd);
        await recorder.flush().catch(() => undefined);
      }
      send(socket, { type: "error", runId, message, nextStep: hint.nextStep });
      await settleRunState(deps, request.sessionId, pendingEnd, request.requestId);
    } finally {
      await releaseLiveRunSlot(deps, runId, socketRuns);
    }

    if (pendingEnd) {
      send(socket, pendingEnd);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const hint = classifyFailure(message);
    send(socket, { type: "error", runId, message, nextStep: hint.nextStep });
    if (socketRuns.has(runId)) {
      await releaseLiveRunSlot(deps, runId, socketRuns);
    }
    send(socket, errorRunEnd(runId, hint.nextStep));
    deps.requestLedger?.finish(request.requestId, "error", runId);
  }
}

async function resolveBoundRuntime(
  deps: RunRouteDeps,
  session: PiSessionRecord,
  options: {
    thinkingLevel?: import("@agent2026/shared").ThinkingLevel;
    compareContent: string;
    images?: import("@agent2026/shared").ImageAttachment[];
  },
): Promise<{
  runtime: ReturnType<typeof assembleRuntime>;
  thinkingLevel: import("@agent2026/shared").ThinkingLevel;
  workspaceRoot: string;
}> {
  let workspaceRoot = deps.workspaceRoot;
  if (deps.trust) {
    workspaceRoot = await resolveSessionWorkspace({
      session,
      fallbackRoot: deps.workspaceRoot,
      requireTrust: Boolean(deps.requireTrust),
      trust: deps.trust,
    });
  }
  const enabledSkills = deps.packageStore?.listEnabledSkills() ?? [];
  const runtime = assembleRuntime({
    config: deps.getConfig(),
    workspaceRoot,
    models: deps.models,
    generalMcp: deps.generalMcp,
    enabledSkills,
    extraTools: deps.packageStore?.listAgentTools() ?? [],
    ...(deps.packageStore && enabledSkills.length > 0
      ? { readSkillTool: createReadSkillTool(deps.packageStore) }
      : {}),
  });
  const { provider, id } = parseModelRef(runtime.modelRef);
  const model = runtime.models.getModel(provider, id);
  if (!model) {
    throw new Error(`Unknown model: ${runtime.modelRef}`);
  }
  const thinkingLevel = options.thinkingLevel ?? runtime.thinkingLevel;
  if (!modelSupportsThinkingLevel(model, thinkingLevel)) {
    throw new Error("当前模型不支持该思考强度");
  }
  if ((options.images?.length ?? 0) > 0 && !model.input.includes("image")) {
    throw new Error("当前模型不支持图片输入");
  }
  if (options.compareContent) {
    assertCompareTools(options.compareContent, deps.getConfig());
  }
  return { runtime, thinkingLevel, workspaceRoot };
}

async function expandIncoming(
  deps: RunRouteDeps,
  content: string,
): Promise<string> {
  if (!deps.packageStore) {
    return content;
  }
  return expandUserText(content, deps.packageStore);
}

function assertCompareTools(content: string, config: AppConfig): void {
  if (!looksLikeCompareRequest(content)) {
    return;
  }
  const missing = missingCompareTools(config.agents.default.tools.builtin);
  if (missing.length > 0) {
    throw new Error(`比对缺少工具：${missing.join("、")}`);
  }
}

function lastUserContent(messages: AgentMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "user") {
      continue;
    }
    return typeof message.content === "string"
      ? message.content
      : contentText(message.content);
  }
  return "";
}

function errorRunEnd(
  runId: string,
  nextStep?: string,
): Extract<RunEvent, { type: "run_end" }> {
  return {
    type: "run_end",
    runId,
    reason: "error",
    detail: "error",
    taskOutcome: "unverifiable",
    ...(nextStep ? { nextStep } : {}),
  };
}

const runSeq = new Map<string, number>();

function send(socket: WsSocket, event: RunEvent): void {
  if (socket.readyState === socket.OPEN) {
    const seq = (runSeq.get(event.runId) ?? 0) + 1;
    runSeq.set(event.runId, seq);
    const payload =
      event.type === "error"
        ? { ...event, message: redactSecrets(event.message), seq }
        : { ...event, seq };
    socket.send(JSON.stringify(payload));
  }
}

function rejectDuplicate(
  socket: WsSocket,
  requestId: string | undefined,
  sessionId: string,
  deps: RunRouteDeps,
): boolean {
  if (!requestId || !deps.requestLedger) {
    return false;
  }
  if (deps.requestLedger.claim(requestId, sessionId) === "accepted") {
    return false;
  }
  const runId = crypto.randomUUID();
  send(socket, {
    type: "error",
    runId,
    message: "重复请求已忽略",
    nextStep: "先查看当前会话快照，确认上次动作是否已执行。",
  });
  send(socket, errorRunEnd(runId, "先查看当前会话快照，确认上次动作是否已执行。"));
  return true;
}

async function rememberConstraint(
  deps: RunRouteDeps,
  sessionId: string,
  text: string,
): Promise<void> {
  const current = await readTaskState(deps.sessionStore.getRootDir(), sessionId);
  await writeTaskState(
    deps.sessionStore.getRootDir(),
    sessionId,
    applyUserConstraint(current, text),
  );
}

async function buildSystemPrompt(
  deps: RunRouteDeps,
  systemPrompt: string,
  recallBlock: string,
  sessionId: string,
): Promise<string> {
  const task = await readTaskState(deps.sessionStore.getRootDir(), sessionId);
  return [
    systemPrompt,
    formatTaskConstraints(task),
    recallBlock,
    "When you need a decision, preference, or missing detail from the user, call the ask_user tool with a clear question and optional short options. Do not invent the user's answer.",
  ]
    .filter((part) => typeof part === "string" && part.trim().length > 0)
    .join("\n\n");
}

async function persistInterrupt(
  deps: RunRouteDeps,
  sessionId: string,
  runId: string,
  reason: "stopped" | "error" | "disconnected",
): Promise<void> {
  try {
    const session = await deps.sessionStore.get(sessionId);
    if (!session) {
      return;
    }
    const rows = await deps.sessionStore.getMessageRows(sessionId);
    const messages = rows
      .map(projectPiMessageRow)
      .filter((row): row is NonNullable<typeof row> => row !== undefined);
    const evidence = collectSessionEvidence(messages);
    const task = await readTaskState(deps.sessionStore.getRootDir(), sessionId);
    const receipts = messages.flatMap((message) =>
      (message.toolCalls ?? []).map((call) => ({
        toolCallId: call.id,
        name: call.name,
        status: "completed" as const,
      })),
    );
    await writeInterrupt(deps.sessionStore.getRootDir(), sessionId, {
      runId,
      reason,
      goal: task?.goal ?? "",
      evidenceVersions: Object.fromEntries(
        evidence.map((item) => [item.path, item.version]),
      ),
      completedSteps: receipts.map((item) => `${item.name}:${item.toolCallId}`),
      todos: task?.todos ?? [],
      receipts,
      interruptedAt: new Date().toISOString(),
    });
  } catch {
    // Session files may already be gone after process shutdown or test cleanup.
  }
}

async function settleRunState(
  deps: RunRouteDeps,
  sessionId: string,
  pendingEnd: Extract<RunEvent, { type: "run_end" }> | undefined,
  requestId?: string,
): Promise<void> {
  if (!pendingEnd) {
    return;
  }
  deps.requestLedger?.finish(requestId, pendingEnd.reason, pendingEnd.runId);
  try {
    const rows = await deps.sessionStore.getMessageRows(sessionId);
    const messages = rows
      .map(projectPiMessageRow)
      .filter((row): row is NonNullable<typeof row> => row !== undefined);
    const evidence = collectSessionEvidence(messages);
    const task =
      (await readTaskState(deps.sessionStore.getRootDir(), sessionId)) ??
      undefined;
    if (task) {
      await writeTaskState(deps.sessionStore.getRootDir(), sessionId, {
        ...task,
        evidenceIds: evidence.map((item) => item.sourceId),
        updatedAt: new Date().toISOString(),
      });
    }
    if (pendingEnd.reason === "completed") {
      await clearInterrupt(deps.sessionStore.getRootDir(), sessionId);
      return;
    }
    await persistInterrupt(
      deps,
      sessionId,
      pendingEnd.runId,
      pendingEnd.reason === "stopped" ? "stopped" : "error",
    );
  } catch {
    // Ignore sidecar writes if the session store has already been torn down.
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
  if (message.type === "user_answer") {
    return (
      typeof message.requestId === "string" &&
      typeof message.answer === "string"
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
  if (message.type === "queue_withdraw") {
    return (
      typeof message.sessionId === "string" &&
      typeof message.runId === "string" &&
      typeof message.itemId === "string"
    );
  }
  if (message.type === "continue") {
    const thinkingOk =
      message.thinkingLevel === undefined ||
      (typeof message.thinkingLevel === "string" &&
        WS_THINKING_LEVELS.has(message.thinkingLevel));
    return typeof message.sessionId === "string" && thinkingOk;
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
        request.content = await expandIncoming(deps, request.content);
        assertCompareTools(request.content, deps.getConfig());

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
        const queue = deps.hub.getLiveRun(request.runId)?.queue;
        const item = queue?.enqueue({
          kind: request.type === "steer" ? "steer" : "follow_up",
          message,
          messageLineId,
          content: request.content,
          ...(images.length > 0 ? { images } : {}),
        });
        if (request.type === "steer") {
          stillAgent.steer(message);
        } else {
          stillAgent.followUp(message);
        }
        send(socket, {
          type: "interjection_accepted",
          runId: request.runId,
          ...(item ? { itemId: item.id, kind: item.kind } : {}),
        });
        if (queue) {
          send(socket, {
            type: "queue_updated",
            runId: request.runId,
            items: queue.pendingItems(),
          });
        }
      } catch (err) {
        reject(err instanceof Error ? err.message : String(err));
      }
    });
  } catch (err) {
    reject(err instanceof Error ? err.message : String(err));
  }
}

function attachLiveQueue(
  deps: RunRouteDeps,
  socket: WsSocket,
  runId: string,
  agent: Agent,
): void {
  deps.hub.attachAgent(runId, agent);
  const queue = createRunQueue();
  deps.hub.attachQueue(runId, queue);
  observeAgentQueues(agent, queue);
  queue.onApplied((item) => {
    send(socket, { type: "queue_item_applied", runId, item });
    send(socket, {
      type: "queue_updated",
      runId,
      items: queue.pendingItems(),
    });
  });
}

async function handleQueueWithdraw(
  socket: WsSocket,
  request: Extract<WsClientMessage, { type: "queue_withdraw" }>,
  deps: RunRouteDeps,
): Promise<void> {
  const fail = (message: string): void => {
    send(socket, {
      type: "error",
      runId: request.runId,
      message,
    });
  };

  if (!deps.hub.canAcceptInterjection(request.runId, request.sessionId)) {
    fail("当前没有可撤回的排队消息");
    return;
  }

  const live = deps.hub.getLiveRun(request.runId);
  const agent = live?.agent;
  const queue = live?.queue;
  if (!live || !agent || !queue) {
    fail("当前没有可撤回的排队消息");
    return;
  }

  try {
    await deps.hub.withInterjection(request.runId, async () => {
      if (!deps.hub.canAcceptInterjection(request.runId, request.sessionId)) {
        fail("当前没有可撤回的排队消息");
        return;
      }
      const stillLive = deps.hub.getLiveRun(request.runId);
      if (stillLive?.agent !== agent || stillLive.queue !== queue) {
        fail("当前没有可撤回的排队消息");
        return;
      }
      const entry = queue.withdraw(request.itemId);
      if (!entry) {
        fail("该条已生效或已不在队列中");
        return;
      }
      rebuildAgentQueue(agent, entry.kind, queue.pendingMessages(entry.kind));
      try {
        await deps.sessionStore.removeMessageById(
          request.sessionId,
          entry.messageLineId,
        );
      } catch (err) {
        queue.restore(entry);
        rebuildAgentQueue(agent, entry.kind, queue.pendingMessages(entry.kind));
        fail(err instanceof Error ? err.message : String(err));
        return;
      }
      send(socket, {
        type: "queue_withdrawn",
        runId: request.runId,
        itemId: request.itemId,
      });
      send(socket, {
        type: "queue_updated",
        runId: request.runId,
        items: queue.pendingItems(),
      });
    });
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}
