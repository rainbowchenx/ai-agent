import { describe, expect, it } from "vitest";
import { formatToolDuration } from "./tool-duration";

describe("formatToolDuration", () => {
  it("shows milliseconds under one second and seconds after that", () => {
    expect(formatToolDuration(42)).toBe("42ms");
    expect(formatToolDuration(1500)).toBe("1.5s");
    expect(formatToolDuration(12000)).toBe("12s");
  });
});
