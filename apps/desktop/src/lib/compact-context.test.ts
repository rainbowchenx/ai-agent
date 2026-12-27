import { describe, expect, it } from "vitest";
import { canShowCompact, countUserTurns } from "./compact-context";

describe("canShowCompact", () => {
  it("shows compact when idle and more than 4 user turns exist", () => {
    expect(
      canShowCompact({
        selectedSessionId: "s1",
        status: "idle",
        userTurnCount: 5,
      }),
    ).toBe(true);
  });

  it("hides compact while running, locked, or at most 4 turns", () => {
    expect(
      canShowCompact({
        selectedSessionId: "s1",
        status: "running",
        userTurnCount: 5,
      }),
    ).toBe(false);
    expect(
      canShowCompact({
        selectedSessionId: "s1",
        status: "idle",
        userTurnCount: 4,
      }),
    ).toBe(false);
    expect(
      canShowCompact({
        selectedSessionId: "s1",
        status: "completed",
        userTurnCount: 5,
        compactLocked: true,
      }),
    ).toBe(false);
  });
});

describe("countUserTurns", () => {
  it("counts user chat items", () => {
    expect(
      countUserTurns([
        { kind: "user" },
        { kind: "assistant" },
        { kind: "user" },
      ]),
    ).toBe(2);
  });
});
