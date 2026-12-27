import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "styles.css"),
  "utf8",
);

describe("clickable control cursors", () => {
  it("uses pointer on enabled buttons and not-allowed when disabled", () => {
    expect(source).toMatch(/button:not\(:disabled\)[\s\S]*cursor:\s*pointer/);
    expect(source).toMatch(/button:disabled[\s\S]*cursor:\s*not-allowed/);
  });
});
