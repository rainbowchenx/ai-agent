import {
  Agent,
  type AgentMessage,
  type AgentTool,
} from "@earendil-works/pi-agent-core";
import type { Model, Models } from "@earendil-works/pi-ai";
import type { PermissionPolicy } from "@agent2026/core";
import type {
  RunEndDetail,
  RunEndReason,
  RunEvent,
  TaskOutcome,
} from "@agent2026/shared";
import type { AskUserBroker } from "../permissions/ask-user-broker.js";
import type { PermissionBroker } from "../permissions/permission-broker.js";
import { createAskUserTool } from "./ask-user-tool.js";
import { parseModelRef } from "./complete-text.js";
import { mapAgentEvent } from "./map-agent-event.js";
import { modelSupportsThinkingLevel } from "./model-capabilities.js";
import { createBeforeToolCall } from "./permission-hook.js";
import {
  classifyTaskOutcome,
  lastAssistantHasToolCalls,
  type ToolResultSignal,
} from "./task-outcome.js";

const DEFAULT_MAX_TURNS = 8;

export type RunPiSessionInput = {
  models: Models;
  model?: Model<any>;
  modelRef?: string;
  systemPrompt: string;
  messages?: AgentMessage[];
  userText: string;
  mode?: "prompt" | "continue";
  images?: import("@agent2026/shared").ImageAttachment[];
  thinkingLevel?: import("@agent2026/shared").ThinkingLevel;
  tools?: AgentTool[];
  permissions: PermissionPolicy;
  broker: PermissionBroker;
  askUserBroker?: AskUserBroker;
  sessionId: string;
  runId: string;
  traceId?: string;
  maxTurns?: number;
  maxToolCalls?: number;
  timeoutMs?: number;
  noProgressLimit?: number;
  workspaceRoot?: string;
  signal?: AbortSignal;
  onAgent?: (agent: Agent) => void;
  afterRunStart?: (agent: Agent) => Promise<void>;
  /** Synchronous in-flight steer/follow_up count check (no microtask yield). */
  isInterjectionIdle?: () => boolean;
  /** Await in-flight steer/follow_up handlers before declaring the run drained. */
  waitInterjectionsIdle?: () => Promise<void>;
  /** Called synchronously once agent queues are drained and interjections are idle. */
  onQueueClosed?: () => void;
  onEvent: (event: RunEvent) => void;
};

export type RunPiSessionResult = {
  reason: RunEndReason;
  detail: RunEndDetail;
  taskOutcome: TaskOutcome;
  messages: AgentMessage[];
  modelPrior: AgentMessage[];
};

function resolveModel(input: RunPiSessionInput): Model<any> {
  if (input.model) {
    return input.model;
  }
  if (!input.modelRef) {
    throw new Error("runPiSession requires model or modelRef");
  }
  const { provider, id } = parseModelRef(input.modelRef);
  const model = input.models.getModel(provider, id);
  if (!model) {
    throw new Error(`Unknown model: ${input.modelRef}`);
  }
  return model;
}

function emitMapped(
  mapped: RunEvent | RunEvent[] | undefined,
  onEvent: (event: RunEvent) => void,
): void {
  if (!mapped) {
    return;
  }
  if (Array.isArray(mapped)) {
    for (const event of mapped) {
      onEvent(event);
    }
    return;
  }
  onEvent(mapped);
}

export async function runPiSession(
  input: RunPiSessionInput,
): Promise<RunPiSessionResult> {
  const { runId, sessionId } = input;
  const traceId = input.traceId ?? crypto.randomUUID();
  let reason: RunEndReason = "completed";
  let agent: Agent | undefined;
  let hitMaxTurns = false;
  const toolResults: ToolResultSignal[] = [];
  const noProgressLimit = input.noProgressLimit ?? 3;
  let lastToolSignature = "";
  let repeatedTools = 0;
  let timedOut = false;
  let noProgress = false;
  const emit = (event: RunEvent): void => {
    if (event.type === "tool_end") {
      toolResults.push({ result: event.result, isError: event.isError });
    }
    if (event.type === "tool_start") {
      const signature = `${event.name}:${JSON.stringify(event.arguments ?? {})}`;
      if (signature === lastToolSignature) {
        repeatedTools += 1;
      } else {
        lastToolSignature = signature;
        repeatedTools = 1;
      }
      if (repeatedTools >= noProgressLimit) {
        noProgress = true;
        agent?.abort();
      }
    }
    input.onEvent(event);
  };

  let modelPrior: AgentMessage[] = input.messages ?? [];
  const finish = (messages: AgentMessage[]): RunPiSessionResult => {
    const classified = classifyTaskOutcome({
      reason,
      budgetExhausted: hitMaxTurns && lastAssistantHasToolCalls(messages),
      toolResults,
    });
    emit({
      type: "run_end",
      runId,
      reason,
      detail: classified.detail,
      taskOutcome: classified.taskOutcome,
    });
    return {
      reason,
      detail: classified.detail,
      taskOutcome: classified.taskOutcome,
      messages,
      modelPrior,
    };
  };

  try {
    const model = resolveModel(input);
    const thinkingLevel = input.thinkingLevel ?? "off";
    if (!modelSupportsThinkingLevel(model, thinkingLevel)) {
      throw new Error("当前模型不支持该思考强度");
    }
    if ((input.images?.length ?? 0) > 0 && !model.input.includes("image")) {
      throw new Error("当前模型不支持图片输入");
    }

    const maxTurns = input.maxTurns ?? DEFAULT_MAX_TURNS;
    let turns = 0;

    agent = new Agent({
      streamFn: (streamModel, context, options) =>
        input.models.streamSimple(streamModel, context, options),
      initialState: {
        systemPrompt: input.systemPrompt,
        model,
        thinkingLevel,
        messages: input.messages ?? [],
        tools: [
          ...(input.tools ?? []),
          ...(input.askUserBroker
            ? [
                createAskUserTool({
                  broker: input.askUserBroker,
                  sessionId,
                  runId,
                  onEvent: emit,
                  signal: input.signal,
                }),
              ]
            : []),
        ],
      },
      sessionId,
      toolExecution: "sequential",
      beforeToolCall: createBeforeToolCall({
        policy: input.permissions,
        broker: input.broker,
        sessionId,
        runId,
        maxToolCalls: input.maxToolCalls,
        workspaceRoot: input.workspaceRoot,
        onEvent: emit,
      }),
      finishTurn: () => {
        turns += 1;
        if (turns >= maxTurns) {
          hitMaxTurns = true;
          return { action: "end" };
        }
      },
    });

    input.onAgent?.(agent);

    emit({ type: "run_start", runId, sessionId, traceId });

    if (input.afterRunStart) {
      await input.afterRunStart(agent);
    }
    modelPrior = agent.state.messages.filter((message) => message.role !== "system");

    agent.subscribe((event) => {
      emitMapped(mapAgentEvent(event, { runId }), emit);
    });

    const onAbort = (): void => {
      agent?.clearAllQueues();
      agent?.abort();
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });
    const timeoutMs = input.timeoutMs;
    const timeout =
      typeof timeoutMs === "number" && timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            agent?.clearAllQueues();
            agent?.abort();
          }, timeoutMs)
        : undefined;

    try {
      if (input.signal?.aborted) {
        reason = "stopped";
        return finish(agent.state.messages);
      }

      const images = input.images?.map((image) => ({
        type: "image" as const,
        data: image.data,
        mimeType: image.mimeType,
      }));
      if (input.mode === "continue") {
        await agent.continue();
      } else {
        await agent.prompt(input.userText, images);
      }
      let settled = false;
      while (!settled) {
        if (!input.signal?.aborted) {
          while (agent.hasQueuedMessages() && !input.signal?.aborted) {
            await agent.continue();
          }
        }
        if (input.signal?.aborted) {
          while (
            input.isInterjectionIdle &&
            !input.isInterjectionIdle() &&
            input.waitInterjectionsIdle
          ) {
            await input.waitInterjectionsIdle();
          }
          settled = true;
          break;
        }
        while (
          input.isInterjectionIdle &&
          !input.isInterjectionIdle() &&
          input.waitInterjectionsIdle
        ) {
          await input.waitInterjectionsIdle();
        }
        if (input.isInterjectionIdle && !input.isInterjectionIdle()) {
          continue;
        }
        if (agent.hasQueuedMessages()) {
          continue;
        }
        input.onQueueClosed?.();
        settled = true;
      }

      if (timedOut) {
        reason = "error";
        emit({
          type: "error",
          runId,
          message: "运行超时",
          nextStep: "缩小资料范围或稍后重试只读步骤。",
        });
      } else if (noProgress) {
        reason = "error";
        emit({
          type: "error",
          runId,
          message: "连续重复同一工具调用，已停止无进展运行",
          nextStep: "改用不同检索条件，或确认资料后继续。",
        });
      } else if (input.signal?.aborted) {
        reason = "stopped";
      } else if (agent.state.errorMessage) {
        reason = "error";
        emit({
          type: "error",
          runId,
          message: agent.state.errorMessage,
        });
      } else {
        reason = "completed";
      }
    } finally {
      if (timeout) {
        clearTimeout(timeout);
      }
      input.signal?.removeEventListener("abort", onAbort);
    }

    return finish(agent.state.messages);
  } catch (err) {
    input.onQueueClosed?.();
    if (timedOut) {
      reason = "error";
      emit({
        type: "error",
        runId,
        message: "运行超时",
        nextStep: "缩小资料范围或稍后重试只读步骤。",
      });
      return finish(agent?.state.messages ?? input.messages ?? []);
    }
    if (input.signal?.aborted) {
      reason = "stopped";
      if (!agent) {
        emit({ type: "run_start", runId, sessionId, traceId });
      }
      return finish(agent?.state.messages ?? input.messages ?? []);
    }
    const message = err instanceof Error ? err.message : String(err);
    reason = "error";
    emit({ type: "error", runId, message });
    return finish(agent?.state.messages ?? input.messages ?? []);
  }
}