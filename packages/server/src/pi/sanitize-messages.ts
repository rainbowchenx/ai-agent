import type { AgentMessage } from "@earendil-works/pi-agent-core";

function toolResultIds(messages: AgentMessage[]): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.role === "toolResult") {
      ids.add(message.toolCallId);
    }
  }
  return ids;
}

/** Drop assistant toolCall blocks that have no matching toolResult. */
export function dropUnpairedToolCalls(
  messages: AgentMessage[],
  pairedAgainst: AgentMessage[] = messages,
): AgentMessage[] {
  const paired = toolResultIds(pairedAgainst);
  const out: AgentMessage[] = [];
  for (const message of messages) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) {
      out.push(message);
      continue;
    }
    const content = message.content.filter((block) => {
      if (block.type !== "toolCall") {
        return true;
      }
      return paired.has(block.id);
    });
    if (content.length === 0) {
      continue;
    }
    if (content.length === message.content.length) {
      out.push(message);
      continue;
    }
    out.push({ ...message, content });
  }
  return out;
}
