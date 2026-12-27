import { describe, expect, it } from "vitest";
import { renderAssistantMarkdown } from "./assistant-markdown";

describe("renderAssistantMarkdown", () => {
  it("renders headings and keeps script tags escaped", () => {
    const html = renderAssistantMarkdown("# 标题\n\n<script>alert(1)</script>");
    expect(html).toContain("<h1>标题</h1>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });
});
