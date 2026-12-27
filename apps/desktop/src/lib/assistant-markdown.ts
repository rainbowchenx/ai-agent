import { renderSafeMarkdown, stripDiffReportFence } from "@agent2026/shared";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderAssistantMarkdown(content: string): string {
  try {
    return renderSafeMarkdown(stripDiffReportFence(content));
  } catch {
    return `<p>${escapeHtml(content)}</p>`;
  }
}
