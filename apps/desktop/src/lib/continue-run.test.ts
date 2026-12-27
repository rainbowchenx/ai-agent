import { describe, expect, it } from "vitest";
import { canShowContinue } from "./continue-run";

describe("canShowContinue", () => {
  it("shows continue after a live error and after reload of an error run", () => {
    expect(
      canShowContinue({
        selectedSessionId: "s1",
        status: "error",
      }),
    ).toBe(true);
    expect(
      canShowContinue({
        selectedSessionId: "s1",
        status: "idle",
        latestRunStatus: "error",
      }),
    ).toBe(true);
  });

  it("hides continue after stop, completion, or while running", () => {
    expect(
      canShowContinue({
        selectedSessionId: "s1",
        status: "stopped",
        latestRunStatus: "stopped",
      }),
    ).toBe(false);
    expect(
      canShowContinue({
        selectedSessionId: "s1",
        status: "completed",
        latestRunStatus: "completed",
      }),
    ).toBe(false);
    expect(
      canShowContinue({
        selectedSessionId: "s1",
        status: "running",
        latestRunStatus: "error",
      }),
    ).toBe(false);
  });
});
