import { describe, expect, it } from "vitest";
import { usageShares } from "./usage-shares";

describe("usageShares", () => {
  it("returns zeros when usage is missing", () => {
    expect(usageShares(null)).toEqual({
      input: 0,
      output: 0,
      total: 0,
      inputPct: 0,
      outputPct: 0,
    });
  });

  it("splits input and output against the larger total", () => {
    expect(
      usageShares({ input: 12, output: 4, totalTokens: 16 }),
    ).toEqual({
      input: 12,
      output: 4,
      total: 16,
      inputPct: 75,
      outputPct: 25,
    });
  });
});
