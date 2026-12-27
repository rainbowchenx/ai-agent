import type { DiffReportView, EvidenceRef } from "./evidence.js";

const COMPARE_TOOLS = ["read_file", "list_dir", "search_text"] as const;
const ABS_PATH = /(?:[A-Za-z]:\\|\/(?:Users|home|var|tmp|opt)\/)[^\s"'`]+/g;
const SECRET =
  /(?:bearer\s+[A-Za-z0-9._\-]+)|(?:(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S+)/gi;

export function reportVersion(report: Omit<DiffReportView, "version" | "raw">): string {
  const payload = JSON.stringify({
    goal: report.goal,
    coverage: report.coverage,
    diffs: report.diffs,
    pending: report.pending,
    next: report.next,
    malformed: report.malformed,
  });
  let hash = 2166136261;
  for (let index = 0; index < payload.length; index += 1) {
    hash ^= payload.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `rep_${(hash >>> 0).toString(16)}`;
}

export function reportToMarkdown(
  report: DiffReportView,
  extras?: { evidence?: EvidenceRef[] },
): string {
  const evidence = new Map(
    (extras?.evidence ?? []).map((item) => [item.sourceId, item]),
  );
  const lines = [
    `# 比对报告`,
    "",
    `版本：${report.version}`,
    report.goal ? `目标：${report.goal}` : "",
    "",
    "## 资料覆盖",
    ...report.coverage.map(
      (item) =>
        `- ${item.path}${item.complete ? "" : "（未完整读取）"}${item.note ? `：${item.note}` : ""}`,
    ),
    "",
    "## 差异",
    ...report.diffs.flatMap((item) => {
      const oldRef = item.old ? evidence.get(item.old.sourceId) : undefined;
      const newRef = item.new ? evidence.get(item.new.sourceId) : undefined;
      return [
        `### ${item.summary}`,
        item.gap ? `- 缺口：${item.gap}` : "",
        oldRef
          ? `- 旧文：${oldRef.path}:${oldRef.startLine}-${oldRef.endLine}`
          : "- 旧文：缺失",
        newRef
          ? `- 新文：${newRef.path}:${newRef.startLine}-${newRef.endLine}`
          : "- 新文：缺失",
        item.impact ? `- 影响：${item.impact}` : "",
        "",
      ];
    }),
    "## 待确认",
    ...(report.pending.length > 0 ? report.pending.map((item) => `- ${item}`) : ["- 无"]),
    "",
    "## 下一步",
    ...(report.next.length > 0 ? report.next.map((item) => `- ${item}`) : ["- 无"]),
    "",
  ];
  return sanitizeExportText(lines.join("\n").replace(/\n{3,}/g, "\n\n").trim());
}

export function sanitizeExportText(text: string): string {
  return text.replace(ABS_PATH, "[path]").replace(SECRET, "[redacted]");
}

export function looksLikeCompareRequest(content: string): boolean {
  const paths = content.match(/\b[\w./\\-]+\.(?:md|txt|markdown)\b/gi) ?? [];
  return paths.length >= 2 || /比对|对比|差异/.test(content);
}

export function missingCompareTools(builtin: string[]): string[] {
  return COMPARE_TOOLS.filter((name) => !builtin.includes(name));
}

export function renderSafeMarkdown(markdown: string): string {
  const escaped = escapeHtml(markdown);
  const blocks = escaped.split(/\n{2,}/);
  return blocks.map(renderBlock).join("");
}

function renderBlock(block: string): string {
  const trimmed = block.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.startsWith("```") && trimmed.endsWith("```")) {
    const body = trimmed.replace(/^```[^\n]*\n?/, "").replace(/```$/, "");
    return `<pre><code>${body}</code></pre>`;
  }
  if (/^#{1,3}\s/.test(trimmed)) {
    const level = trimmed.startsWith("###") ? 3 : trimmed.startsWith("##") ? 2 : 1;
    return `<h${level}>${inline(trimmed.replace(/^#{1,3}\s/, ""))}</h${level}>`;
  }
  if (trimmed.includes("|") && /\n\|?\s*-+/.test(`\n${trimmed}`)) {
    return renderTable(trimmed);
  }
  if (/^[-*]\s/m.test(trimmed)) {
    const items = trimmed
      .split("\n")
      .filter((line) => /^[-*]\s/.test(line))
      .map((line) => `<li>${inline(line.replace(/^[-*]\s/, ""))}</li>`)
      .join("");
    return `<ul>${items}</ul>`;
  }
  return `<p>${inline(trimmed.replace(/\n/g, "<br>"))}</p>`;
}

function renderTable(block: string): string {
  const rows = block
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/^\|?\s*-+/.test(line.replace(/\|/g, "")));
  const html = rows
    .map((line, index) => {
      const cells = line
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cell.trim());
      const tag = index === 0 ? "th" : "td";
      return `<tr>${cells.map((cell) => `<${tag}>${inline(cell)}</${tag}>`).join("")}</tr>`;
    })
    .join("");
  return `<table>${html}</table>`;
}

function inline(text: string): string {
  return text
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
