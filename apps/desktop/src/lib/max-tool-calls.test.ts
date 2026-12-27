import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_TOOL_CALLS,
  maxToolCallsSliderMax,
  parseMaxToolCalls,
} from "./max-tool-calls";

describe("max tool calls slider mapping", () => {
  it("treats blank input as unlimited", () => {
    expect(parseMaxToolCalls("")).toBeNull();
    expect(parseMaxToolCalls("  ")).toBeNull();
  });

  it("parses a positive integer and falls back to the default", () => {
    expect(parseMaxToolCalls("12")).toBe(12);
    expect(parseMaxToolCalls("nope")).toBe(DEFAULT_MAX_TOOL_CALLS);
  });

  it("keeps the slider max at 100 unless a saved value is larger", () => {
    expect(maxToolCallsSliderMax(null)).toBe(100);
    expect(maxToolCallsSliderMax(40)).toBe(100);
    expect(maxToolCallsSliderMax(140)).toBe(140);
  });
});
