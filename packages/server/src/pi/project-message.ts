import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { contentText } from "@earendil-works/pi-ai";
import type { MessageDto, MessageRole, MessageUsage } from "@agent2026/shared";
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

function userImages(
  content: Extract<AgentMessage, { role: "user" }>["content"],
): MessageDto["images"] {
  if (!Array.isArray(content)) {
    return undefined;
  }
  const images = content
    .filter((block) => block.type === "image")
    .flatMap((block) => {
      if (
        block.mimeType === "image/jpeg" ||
        block.mimeType === "image/png" ||
        block.mimeType === "image/webp" ||
        block.mimeType === "image/gif"
      ) {
        return [{ mimeType: block.mimeType, data: block.data }];
      }
      return [];
    });
  return images.length > 0 ? images : undefined;
}

export function projectUsage(usage: unknown): MessageUsage | undefined {
  if (!usage || typeof usage !== "object") {
    return undefined;
  }
  const value = usage as {
    input?: unknown;
    output?: unknown;
    cacheRead?: unknown;
    cacheWrite?: unknown;
    totalTokens?: unknown;
    cost?: { total?: unknown };
  };
  if (
    typeof value.input !== "number" ||
    typeof value.output !== "number" ||
    typeof value.cacheRead !== "number" ||
    typeof value.cacheWrite !== "number" ||
    typeof value.totalTokens !== "number"
  ) {
    return undefined;
  }
  return {
    input: value.input,
    output: value.output,
    cacheRead: value.cacheRead,
    cacheWrite: value.cacheWrite,
    totalTokens: value.totalTokens,
    ...(typeof value.cost?.total === "number"
      ? { costTotal: value.cost.total }
      : {}),
  };
}

function assistantThinking(
  message: Extract<AgentMessage, { role: "assistant" }>,
): string | undefined {
  const parts = message.content.flatMap((block) => {
    if (block.type !== "thinking") {
      return [];
    }
    if (block.redacted) {
      return ["思考内容已隐藏"];
    }
    return block.thinking ? [block.thinking] : [];
  });
  return parts.length > 0 ? parts.join("\n") : undefined;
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
  const images =
    row.message.role === "user" ? userImages(row.message.content) : undefined;
  const thinking =
    row.message.role === "assistant"
      ? assistantThinking(row.message)
      : undefined;
  const toolCalls =
    row.message.role === "assistant"
      ? assistantToolCalls(row.message)
      : [];
  const usage =
    row.message.role === "assistant"
      ? projectUsage(row.message.usage)
      : undefined;
  const toolCallId =
    row.message.role === "toolResult" ? row.message.toolCallId : undefined;
  const toolName =
    row.message.role === "toolResult" ? row.message.toolName : undefined;
  const durationMs =
    row.message.role === "toolResult" &&
    typeof row.message.durationMs === "number"
      ? row.message.durationMs
      : undefined;
  return {
    id: row.id,
    role,
    content: piMessageContent(row.message),
    createdAt: row.createdAt,
    ...(images ? { images } : {}),
    ...(thinking ? { thinking } : {}),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(usage ? { usage } : {}),
    ...(toolCallId ? { toolCallId } : {}),
    ...(toolName ? { toolName } : {}),
    ...(row.message.role === "toolResult" && row.message.isError ? { isError: true } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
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
