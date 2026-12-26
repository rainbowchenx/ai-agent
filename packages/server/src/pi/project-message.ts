import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { contentText } from "@earendil-works/pi-ai";
import type { MessageDto, MessageRole } from "@agent2026/shared";
import type { PiStoredMessageRow } from "./jsonl-session-store.js";

export type DistillMessage = {
  role: string;
  content: string;
};

function userOrSystemText(
  content: Extract<AgentMessage, { role: "user" | "system" }>["content"],
): string {
  return contentText(content);
}

function assistantToolCalls(
  message: Extract<AgentMessage, { role: "assistant" }>,
): Array<{ id: string; name: string; arguments: unknown }> {
  return message.content
    .filter((block) => block.type === "toolCall")
    .map((block) => ({
      id: block.id,
      name: block.name,
      arguments: block.arguments,
    }));
}

function assistantText(
  message: Extract<AgentMessage, { role: "assistant" }>,
): string {
  return contentText(message.content);
}

export function piMessageRole(message: AgentMessage): MessageRole | undefined {
  switch (message.role) {
    case "user":
    case "assistant":
    case "system":
      return message.role;
    case "toolResult":
      return "tool";
    default:
      return undefined;
  }
}

export function piMessageContent(message: AgentMessage): string {
  switch (message.role) {
    case "user":
    case "system":
      return userOrSystemText(message.content);
    case "assistant": {
      const text = assistantText(message);
      const toolCalls = assistantToolCalls(message);
      if (toolCalls.length > 0 && text.length === 0) {
        return JSON.stringify(toolCalls);
      }
      return text;
    }
    case "toolResult":
      return contentText(message.content);
    default:
      return "";
  }
}

export function projectPiMessageRow(row: PiStoredMessageRow): MessageDto | undefined {
  const role = piMessageRole(row.message);
  if (!role) {
    return undefined;
  }
  return {
    id: row.id,
    role,
    content: piMessageContent(row.message),
    createdAt: row.createdAt,
  };
}

export function projectPiMessageForDistill(
  message: AgentMessage,
): DistillMessage | undefined {
  const role = piMessageRole(message);
  if (!role || role === "system") {
    return undefined;
  }
  return {
    role,
    content: piMessageContent(message),
  };
}
