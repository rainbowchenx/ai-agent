import type {
  BeforeToolCallContext,
  BeforeToolCallResult,
} from "@earendil-works/pi-agent-core";
import {
  evaluatePermission,
  type PermissionPolicy,
} from "@agent2026/core";
import type { RunEvent } from "@agent2026/shared";
import type { PermissionBroker } from "../permissions/permission-broker.js";

const TOOL_LIMIT_EXCEEDED = "Tool call limit exceeded";

export type CreateBeforeToolCallOptions = {
  policy: PermissionPolicy;
  broker: PermissionBroker;
  sessionId: string;
  runId: string;
  maxToolCalls?: number;
  onEvent: (event: RunEvent) => void;
};

export function createBeforeToolCall(
  opts: CreateBeforeToolCallOptions,
): (
  context: BeforeToolCallContext,
  signal?: AbortSignal,
) => Promise<BeforeToolCallResult | undefined> {
  let toolCalls = 0;
  const maxToolCalls = opts.maxToolCalls ?? Number.POSITIVE_INFINITY;

  return async (context, signal) => {
    if (signal?.aborted) {
      return { block: true, reason: "Operation aborted" };
    }

    if (toolCalls >= maxToolCalls) {
      return { block: true, reason: TOOL_LIMIT_EXCEEDED };
    }
    toolCalls += 1;

    const toolName = context.toolCall.name;
    const args = context.args ?? context.toolCall.arguments;

    const decision = await evaluatePermission({
      policy: opts.policy,
      toolName,
      arguments: args,
      isPreAllowed: (name) => opts.broker.isSessionAllowed(opts.sessionId, name),
      signal,
      onRequest: (request) => {
        opts.onEvent({
          type: "permission_request",
          runId: opts.runId,
          requestId: request.requestId,
          toolName: request.toolName,
          arguments: request.arguments,
        });
      },
      onPermissionRequest: (request) =>
        opts.broker.wait(
          {
            requestId: request.requestId,
            sessionId: opts.sessionId,
            toolName: request.toolName,
            runId: opts.runId,
          },
          signal,
        ),
    });

    if (decision.aborted || signal?.aborted) {
      return { block: true, reason: "Operation aborted" };
    }

    if (!decision.allow) {
      return {
        block: true,
        reason: `Permission denied for tool: ${toolName}`,
      };
    }

    opts.onEvent({
      type: "tool_start",
      runId: opts.runId,
      toolCallId: context.toolCall.id,
      name: toolName,
      arguments: args,
    });

    return undefined;
  };
}
