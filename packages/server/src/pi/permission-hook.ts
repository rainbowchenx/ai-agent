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
import { permissionGrantKey } from "../permissions/grant-key.js";

const TOOL_LIMIT_EXCEEDED = "Tool call limit exceeded";
const AUTO_ALLOW_READ_TOOLS = new Set([
  "read_file",
  "list_dir",
  "search_text",
  "read_skill",
]);

export type CreateBeforeToolCallOptions = {
  policy: PermissionPolicy;
  broker: PermissionBroker;
  sessionId: string;
  runId: string;
  maxToolCalls?: number;
  workspaceRoot?: string;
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
    if (toolName === "ask_user") {
      opts.onEvent({
        type: "tool_start",
        runId: opts.runId,
        toolCallId: context.toolCall.id,
        name: toolName,
        arguments: args,
      });
      return undefined;
    }
    const grantKey = permissionGrantKey({
      toolName,
      arguments: args,
      workspaceRoot: opts.workspaceRoot,
    });

    const policy =
      opts.policy.mode === "default" && !AUTO_ALLOW_READ_TOOLS.has(toolName)
        ? { ...opts.policy, mode: "ask_all" as const }
        : opts.policy;

    const decision = await evaluatePermission({
      policy,
      toolName,
      arguments: args,
      isPreAllowed: () => opts.broker.isSessionAllowed(opts.sessionId, grantKey),
      signal,
      onRequest: (request) => {
        opts.onEvent({
          type: "permission_request",
          toolCallId: context.toolCall.id,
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
            grantKey,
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
