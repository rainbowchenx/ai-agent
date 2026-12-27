import { describe, expect, it } from "vitest";
import { shouldShowRunActivity } from "./run-activity";

describe("shouldShowRunActivity", () => {
  it("hides activity when the run is idle", () => {
    expect(shouldShowRunActivity("idle", [])).toBe(false);
  });

  it("shows activity while running before assistant text arrives", () => {
    expect(shouldShowRunActivity("running", [{ kind: "user", content: "hi" }])).toBe(
      true,
    );
    expect(
      shouldShowRunActivity("running", [
        { kind: "assistant", content: "", streaming: true },
      ]),
    ).toBe(true);
  });

  it("hides activity once streaming assistant text exists", () => {
    expect(
      shouldShowRunActivity("running", [
        { kind: "assistant", content: "hello", streaming: true },
      ]),
    ).toBe(false);
  });
});
