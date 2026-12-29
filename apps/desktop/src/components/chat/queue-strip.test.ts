import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "queue-strip.tsx"),
  "utf8",
);

describe("queue strip markup", () => {
  it("exposes queue selectors and kind labels", () => {
    expect(source).toContain("data-queue-strip");
    expect(source).toContain("data-queue-item");
    expect(source).toContain("data-queue-withdraw");
    expect(source).toContain("data-queue-kind");
    expect(source).toContain("data-queue-id");
    expect(source).toContain("下轮生效");
    expect(source).toContain("本轮结束后发送");
  });
});
