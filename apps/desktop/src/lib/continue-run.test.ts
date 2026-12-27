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

  it("shows continue after a live stop and after reload of a stopped run", () => {
    expect(
      canShowContinue({
        selectedSessionId: "s1",
        status: "stopped",
      }),
    ).toBe(true);
    expect(
      canShowContinue({
        selectedSessionId: "s1",
        status: "idle",
        latestRunStatus: "stopped",
      }),
    ).toBe(true);
  });

  it("hides continue after completion or while running", () => {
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
