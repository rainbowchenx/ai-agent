import { describe, expect, it } from "vitest";
import {
  canRunCompact,
  canShowCompact,
  compactHint,
  countUserTurns,
} from "./compact-context";

describe("canShowCompact", () => {
  it("shows compact when idle even before five user turns", () => {
    expect(
      canShowCompact({
        selectedSessionId: "s1",
        status: "idle",
        userTurnCount: 1,
      }),
    ).toBe(true);
  });

  it("hides compact while running or compacting", () => {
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
        userTurnCount: 5,
        compacting: true,
      }),
    ).toBe(false);
  });
});

describe("canRunCompact", () => {
  it("allows compact only after more than 4 user turns and when unlocked", () => {
    expect(
      canRunCompact({
        selectedSessionId: "s1",
        status: "idle",
        userTurnCount: 5,
      }),
    ).toBe(true);
    expect(
      canRunCompact({
        selectedSessionId: "s1",
        status: "idle",
        userTurnCount: 4,
      }),
    ).toBe(false);
    expect(
      canRunCompact({
        selectedSessionId: "s1",
        status: "completed",
        userTurnCount: 5,
        compactLocked: true,
      }),
    ).toBe(false);
  });
});

describe("compactHint", () => {
  it("explains remaining turns or a compact lock", () => {
    expect(
      compactHint({
        selectedSessionId: "s1",
        status: "idle",
        userTurnCount: 2,
      }),
    ).toBe("再完成 3 轮对话后可压缩");
    expect(
      compactHint({
        selectedSessionId: "s1",
        status: "idle",
        userTurnCount: 5,
        compactLocked: true,
      }),
    ).toBe("请先再发一轮后再压缩");
    expect(
      compactHint({
        selectedSessionId: "s1",
        status: "idle",
        userTurnCount: 5,
      }),
    ).toBeNull();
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
