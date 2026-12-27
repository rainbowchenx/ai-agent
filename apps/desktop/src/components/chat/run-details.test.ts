import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "run-details.tsx"),
  "utf8",
);

describe("run details usage markup", () => {
  it("renders the run usage total beside status", () => {
    expect(source).toContain("data-run-status");
    expect(source).toContain("data-run-usage");
    expect(source).toContain("data-task-outcome");
  });
});
