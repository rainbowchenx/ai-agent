import { describe, expect, it } from "vitest";
import {
  clampThinkingLevel,
  thinkingLevelFromIndex,
  thinkingLevelIndex,
  thinkingLevelLabel,
} from "./thinking-level";

describe("thinking level slider mapping", () => {
  it("maps the seven levels onto slider indexes", () => {
    expect(thinkingLevelIndex("off")).toBe(0);
    expect(thinkingLevelIndex("max")).toBe(6);
    expect(thinkingLevelFromIndex(3)).toBe("medium");
    expect(thinkingLevelFromIndex(99)).toBe("max");
    expect(thinkingLevelFromIndex(-1)).toBe("off");
  });

  it("returns the Chinese label for the current level", () => {
    expect(thinkingLevelLabel("medium")).toBe("中");
    expect(thinkingLevelLabel("off")).toBe("关闭");
  });

  it("clamps unsupported thinking levels to the nearest supported level", () => {
    expect(clampThinkingLevel("low", ["off"])).toBe("off");
    expect(clampThinkingLevel("medium", ["off", "low", "high"])).toBe("high");
    expect(clampThinkingLevel("max", ["off", "high"])).toBe("high");
    expect(clampThinkingLevel("low", ["off", "low", "high"])).toBe("low");
  });
});
