import {
  Agent,
  type AgentMessage,
  type AgentTool,
} from "@earendil-works/pi-agent-core";
import type { Model, Models } from "@earendil-works/pi-ai";
import type { PermissionPolicy } from "@agent2026/core";
import type { RunEndReason, RunEvent } from "@agent2026/shared";
import type { PermissionBroker } from "../permissions/permission-broker.js";
import { parseModelRef } from "./complete-text.js";
import { mapAgentEvent } from "./map-agent-event.js";
import { createBeforeToolCall } from "./permission-hook.js";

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
  sessionId: string;
  runId: string;
  traceId?: string;
  maxTurns?: number;
  maxToolCalls?: number;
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
  const emit = (event: RunEvent): void => {
    input.onEvent(event);
  };

  let reason: RunEndReason = "completed";
  let agent: Agent | undefined;

  let modelPrior: AgentMessage[] = input.messages ?? [];
  const finish = (messages: AgentMessage[]): RunPiSessionResult => {
    emit({ type: "run_end", runId, reason });
    return { reason, messages, modelPrior };
  };

  try {
    const model = resolveModel(input);
    const thinkingLevel = input.thinkingLevel ?? "off";
    if (thinkingLevel !== "off" && model.reasoning !== true) {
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
        tools: input.tools ?? [],
      },
      sessionId,
      toolExecution: "sequential",
      beforeToolCall: createBeforeToolCall({
        policy: input.permissions,
        broker: input.broker,
        sessionId,
        runId,
        maxToolCalls: input.maxToolCalls,
        onEvent: emit,
      }),
      finishTurn: () => {
        turns += 1;
        if (turns >= maxTurns) {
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

      if (input.signal?.aborted) {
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
      input.signal?.removeEventListener("abort", onAbort);
    }

    return finish(agent.state.messages);
  } catch (err) {
    input.onQueueClosed?.();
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