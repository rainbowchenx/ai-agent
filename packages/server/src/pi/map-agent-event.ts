import type { AgentEvent } from "@earendil-works/pi-agent-core";
import { contentText } from "@earendil-works/pi-ai";
import type { RunEvent } from "@agent2026/shared";

function toolResultText(result: unknown): string {
  if (typeof result === "string") {
    return result;
  }
  if (result && typeof result === "object" && "content" in result) {
    const content = (result as { content: unknown }).content;
    if (Array.isArray(content)) {
      return contentText(content);
    }
    if (typeof content === "string") {
      return content;
    }
  }
  if (result == null) {
    return "";
  }
  return String(result);
}

export function mapAgentEvent(
  event: AgentEvent,
  ids: { runId: string },
): RunEvent | RunEvent[] | undefined {
  switch (event.type) {
    case "message_update":
      if (event.assistantMessageEvent.type === "text_delta") {
        return {
          type: "message_delta",
          runId: ids.runId,
          delta: event.assistantMessageEvent.delta,
        };
      }
      return undefined;
    case "tool_execution_start":
      return {
        type: "tool_start",
        runId: ids.runId,
        toolCallId: event.toolCallId,
        name: event.toolName,
        arguments: event.args,
      };
    case "tool_execution_end":
      return {
        type: "tool_end",
        runId: ids.runId,
        toolCallId: event.toolCallId,
        name: event.toolName,
        result: toolResultText(event.result),
        isError: event.isError,
      };
    case "agent_end":
      return undefined;
    default:
      return undefined;
  }
}
