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
    const output: string[] = [];
    let lines: string[] = [];
    let language: string | null = null;
    let list = false;
    const flush = () => {
      if (!lines.length) return;
      const body = lines.join("\n");
      if (language === null) output.push(renderSafeMarkdown(body));
      else output.push(
        '<div class="code-sample"><div><span>' + escapeHtml(language || "代码") +
        '</span><button type="button" data-copy-code>复制代码</button></div><pre><code>' +
        escapeHtml(body) + '</code></pre></div>',
      );
      lines = [];
    };
    // Split prose before rendering. Blank lines and list markers inside a
    // fenced block must survive intact, even before its closing fence streams in.
    for (const line of stripDiffReportFence(content).split(/\r?\n/)) {
      if (language !== null) {
        if (/^\s*```\s*$/.test(line)) {
          flush();
          language = null;
        } else lines.push(line);
        continue;
      }
      const fence = /^\s*```([^`]*)$/.exec(line);
      const bullet = /^[-*]\s/.test(line);
      const heading = /^#{1,3}\s/.test(line);
      if (fence || heading || !line.trim() || list !== bullet) flush();
      list = bullet;
      if (fence) language = fence[1].trim();
      else if (heading) output.push(renderSafeMarkdown(line));
      else if (line.trim()) lines.push(line);
    }
    flush();
    return output.join("");
  } catch {
    return `<p>${escapeHtml(content)}</p>`;
  }
}
