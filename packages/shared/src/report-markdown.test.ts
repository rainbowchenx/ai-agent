import { describe, expect, it } from "vitest";
import type { DiffReportView } from "./evidence.js";
import {
  looksLikeCompareRequest,
  missingCompareTools,
  renderSafeMarkdown,
  reportToMarkdown,
  sanitizeExportText,
} from "./report-markdown.js";

const report: DiffReportView = {
  goal: "找出权限变化",
  coverage: [{ path: "docs/old.md", complete: true }],
  diffs: [
    {
      id: "d1",
      summary: "新增确认",
      old: { sourceId: "src_old" },
      new: { sourceId: "src_new" },
    },
  ],
  pending: ["缺目录页"],
  next: ["核对权限卡"],
  malformed: false,
  raw: "raw",
  version: "rep_1",
};

describe("report markdown", () => {
  it("renders tables and code without keeping raw html", () => {
    const html = renderSafeMarkdown(
      "# 标题\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```\n<script>alert(1)</script>\n```\n\n<img src=x onerror=alert(1)>",
    );
    expect(html).toContain("<h1>标题</h1>");
    expect(html).toContain("<table>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
  });

  it("does not turn markdown links into navigable anchors", () => {
    const html = renderSafeMarkdown("[外部](https://evil.example)");
    expect(html).not.toContain("<a ");
    expect(html).toContain("[外部](https://evil.example)");
  });

  it("exports relative report markdown without secrets or absolute paths", () => {
    const markdown = reportToMarkdown(report, {
      evidence: [
        {
          sourceId: "src_old",
          path: "docs/old.md",
          version: "sha256:1",
          startLine: 1,
          endLine: 2,
          complete: true,
          excerpt: "old text",
        },
      ],
    });
    const sanitized = sanitizeExportText(
      `${markdown}\nD:\\\\secrets\\\\.env\nAuthorization: Bearer sk-live-123\napi_key=abcd`,
    );
    expect(markdown).toContain("docs/old.md");
    expect(markdown).toContain("rep_1");
    expect(sanitized).not.toMatch(/[A-Za-z]:\\/);
    expect(sanitized).not.toContain("sk-live-123");
    expect(sanitized).not.toContain("abcd");
  });

  it("detects compare requests and missing tools", () => {
    expect(looksLikeCompareRequest("比较 old.md 和 new.md 的差异")).toBe(true);
    expect(looksLikeCompareRequest("Reply with exactly: OK")).toBe(false);
    expect(missingCompareTools(["http_fetch", "read_file"])).toEqual([
      "list_dir",
      "search_text",
    ]);
  });
});
