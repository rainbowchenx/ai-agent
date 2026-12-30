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

it("keeps prose around lists and blank lines inside escaped code", () => {
  const html = renderAssistantMarkdown("## 结论\n保留前文\n- 要点\n保留后文\n```js\nconst x = 1;\n\n<script>\n```");
  expect(html).toContain("<h2>结论</h2><p>保留前文</p><ul><li>要点</li></ul><p>保留后文</p>");
  expect(html).toContain("<code>const x = 1;\n\n&lt;script&gt;</code>");
  expect(html).toContain("data-copy-code");
});
