import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyUserConstraint,
  formatTaskConstraints,
  readInterrupt,
  readTaskState,
  writeInterrupt,
  writeTaskState,
} from "./task-store.js";

describe("session task store", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("keeps the original goal and records later corrections", () => {
    const first = applyUserConstraint(undefined, "比较 old.md 和 new.md");
    const next = applyUserConstraint(first, "只看权限变化，不要改文件");
    expect(next.goal).toBe("比较 old.md 和 new.md");
    expect(next.latestCorrection).toContain("只看权限变化");
    expect(next.prohibitions[0]).toContain("不要改文件");
    expect(formatTaskConstraints(next)).toContain("目标：比较 old.md 和 new.md");
  });

  it("persists interrupt records across reads", async () => {
    dir = await mkdtemp(join(tmpdir(), "task-store-"));
    await writeTaskState(dir, "sess-1", applyUserConstraint(undefined, "核对差异"));
    await writeInterrupt(dir, "sess-1", {
      runId: "run-1",
      reason: "disconnected",
      goal: "核对差异",
      evidenceVersions: { "old.md": "sha256:1" },
      completedSteps: ["read old.md"],
      todos: ["read new.md"],
      receipts: [{ toolCallId: "t1", name: "read_file", status: "completed" }],
      interruptedAt: "2026-12-27T00:00:00.000Z",
    });
    expect((await readTaskState(dir, "sess-1"))?.goal).toBe("核对差异");
    expect((await readInterrupt(dir, "sess-1"))?.reason).toBe("disconnected");
  });
});
