import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "workbench.tsx"),
  "utf8",
);

describe("workbench thinking control", () => {
  it("keeps data-thinking-level on a slider instead of a select", () => {
    expect(source).toContain("data-thinking-level");
    expect(source).toContain("ThinkingLevelSlider");
    expect(source).not.toMatch(
      /data-thinking-level[\s\S]*GlassSelect[\s\S]*思考强度/,
    );
  });
});
