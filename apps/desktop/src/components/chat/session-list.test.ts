import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "session-list.tsx"),
  "utf8",
);

describe("session list mutation markup", () => {
  it("keeps existing selectors and adds rename and delete controls", () => {
    expect(source).toContain("data-session-list");
    expect(source).toContain("data-session-create");
    expect(source).toContain("data-session-title-input");
    expect(source).toContain("data-session-item");
    expect(source).toContain("data-session-id");
    expect(source).toContain("data-session-rename");
    expect(source).toContain("data-session-delete");
    expect(source).toContain("data-session-rename-input");
    expect(source).toContain("data-session-delete-confirm");
    expect(source).toContain("data-session-running");
    expect(source).toContain("data-session-pin");
    expect(source).toContain("data-session-export");
    expect(source).toContain("data-session-archive");
    expect(source).toContain("data-session-show-archived");
  });
});
