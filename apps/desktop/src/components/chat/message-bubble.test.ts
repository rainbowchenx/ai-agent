import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "message-bubble.tsx"),
  "utf8",
);

describe("message bubble thinking markup", () => {
  it("renders a collapsed thinking block", () => {
    expect(source).toContain("data-thinking-block");
    expect(source).toContain("<details");
    expect(source).not.toMatch(/<details[^>]*\sopen/);
    expect(source).toContain("data-message-image");
    expect(source).toContain("data-message-usage");
    expect(source).toContain("renderAssistantMarkdown");
    expect(source).toContain("data-message-markdown");
  });
});
