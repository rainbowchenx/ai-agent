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
  tools?: AgentTool[];
  permissions: PermissionPolicy;
  broker: PermissionBroker;
  sessionId: string;
  runId: string;
  traceId?: string;
  maxTurns?: number;
  maxToolCalls?: number;
  signal?: AbortSignal;
  onEvent: (event: RunEvent) => void;
};

export type RunPiSessionResult = {
  reason: RunEndReason;
  messages: AgentMessage[];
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

  emit({ type: "run_start", runId, sessionId, traceId });

  let reason: RunEndReason = "completed";
  let agent: Agent | undefined;

  const finish = (messages: AgentMessage[]): RunPiSessionResult => {
    emit({ type: "run_end", runId, reason });
    return { reason, messages };
  };

  try {
    const model = resolveModel(input);
    const maxTurns = input.maxTurns ?? DEFAULT_MAX_TURNS;
    let turns = 0;

    agent = new Agent({
      streamFn: (streamModel, context, options) =>
        input.models.streamSimple(streamModel, context, options),
      initialState: {
        systemPrompt: input.systemPrompt,
        model,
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

    agent.subscribe((event) => {
      emitMapped(mapAgentEvent(event, { runId }), emit);
    });

    const onAbort = (): void => {
      agent?.abort();
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });

    try {
      if (input.signal?.aborted) {
        reason = "stopped";
        return finish(agent.state.messages);
      }

      await agent.prompt(input.userText);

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
    if (input.signal?.aborted) {
      reason = "stopped";
      return finish(agent?.state.messages ?? input.messages ?? []);
    }
    const message = err instanceof Error ? err.message : String(err);
    reason = "error";
    emit({ type: "error", runId, message });
    return finish(agent?.state.messages ?? input.messages ?? []);
  }
}
