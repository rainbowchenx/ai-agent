import {
  sanitizeExportText,
  type GetSessionResponse,
  type MessageDto,
} from "@agent2026/shared";

const ROLE_LABEL: Record<MessageDto["role"], string> = {
  user: "用户",
  assistant: "助手",
  system: "系统",
  tool: "工具",
};

export function sessionToMarkdown(session: GetSessionResponse): string {
  const title = session.title?.trim() || "未命名会话";
  const lines = [`# ${title}`, ""];
  for (const message of session.messages) {
    if (!message.content.trim() && !message.thinking) {
      continue;
    }
    lines.push(`## ${ROLE_LABEL[message.role]}`);
    lines.push("");
    if (message.thinking?.trim()) {
      lines.push(message.thinking.trim());
      lines.push("");
    }
    if (message.content.trim()) {
      lines.push(message.content.trim());
      lines.push("");
    }
  }
  return sanitizeExportText(lines.join("\n").trim() + "\n");
}
