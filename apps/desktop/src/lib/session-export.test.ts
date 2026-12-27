import { describe, expect, it } from "vitest";
import { sessionToMarkdown } from "./session-export";

describe("sessionToMarkdown", () => {
  it("exports user and assistant turns and redacts secrets", () => {
    const markdown = sessionToMarkdown({
      id: "s1",
      title: "比对",
      messages: [
        {
          id: "m1",
          role: "user",
          content: "看 D:\\\\secrets\\\\.env",
          createdAt: "t",
        },
        {
          id: "m2",
          role: "assistant",
          content: "Authorization: Bearer sk-live-123",
          createdAt: "t",
        },
      ],
    });
    expect(markdown).toContain("# 比对");
    expect(markdown).toContain("## 用户");
    expect(markdown).toContain("## 助手");
    expect(markdown).not.toMatch(/[A-Za-z]:\\/);
    expect(markdown).not.toContain("sk-live-123");
  });
});
