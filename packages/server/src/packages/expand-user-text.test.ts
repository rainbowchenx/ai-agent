import { describe, expect, it } from "vitest";
import { expandPrompt } from "./expand-user-text.js";
import { formatSkillsForPrompt } from "./skill-prompt.js";

describe("prompt and skill prompt helpers", () => {
  it("expands Pi prompt placeholders", () => {
    expect(expandPrompt("Review $1 about ${2:-security}.", 'api "auth flow"')).toBe(
      "Review api about auth flow.",
    );
    expect(expandPrompt("Focus ${1:-correctness}.", "")).toBe(
      "Focus correctness.",
    );
  });

  it("lists visible skills for the system prompt", () => {
    const text = formatSkillsForPrompt([
      {
        name: "pdf-tools",
        description: "Extract PDF text.",
        packageName: "pdf-pack",
        disableModelInvocation: false,
      },
      {
        name: "secret",
        description: "Hidden.",
        packageName: "pdf-pack",
        disableModelInvocation: true,
      },
    ]);
    expect(text).toContain("<name>pdf-tools</name>");
    expect(text).not.toContain("secret");
    expect(text).toContain("read_skill");
  });
});
