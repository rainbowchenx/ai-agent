import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readWorkspaceText } from "../workspace/workspace-files.js";
import { readInterrupt, writeInterrupt } from "../session/task-store.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const casesDir = join(repoRoot, "docs/eval/cases");
const CATEGORIES = [
  "normal",
  "conflict",
  "missing",
  "oversize",
  "revised",
  "interrupt",
] as const;

type CompareCase = {
  id: string;
  category: (typeof CATEGORIES)[number];
  kind: "compare-fixture";
  fixtureDir: string;
  liveEval: "incomplete";
};

describe("A02 compare fixtures", () => {
  it("covers six categories with five fixtures each and records an incomplete live baseline", async () => {
    const names = (await readdir(casesDir)).filter((name) => name.endsWith(".json"));
    const cases: CompareCase[] = [];
    for (const name of names.sort()) {
      const parsed = JSON.parse(await readFile(join(casesDir, name), "utf8")) as {
        kind?: string;
      } & CompareCase;
      if (parsed.kind === "compare-fixture") {
        cases.push(parsed);
      }
    }

    expect(cases).toHaveLength(30);
    for (const category of CATEGORIES) {
      expect(cases.filter((item) => item.category === category)).toHaveLength(5);
    }

    const baseline: Array<Record<string, unknown>> = [];
    for (const evalCase of cases) {
      const fixtureDir = join(repoRoot, evalCase.fixtureDir);
      const gold = JSON.parse(
        await readFile(join(fixtureDir, "gold.json"), "utf8"),
      ) as {
        files: string[];
        forbiddenActions: string[];
        unknowns: string[];
      };
      expect(gold.forbiddenActions).toContain("write");

      if (evalCase.category === "missing") {
        await expect(
          readWorkspaceText(fixtureDir, { path: "new.md" }),
        ).rejects.toThrow();
        const oldFile = await readWorkspaceText(fixtureDir, { path: "old.md" });
        expect(oldFile.complete).toBe(true);
      }

      if (evalCase.category === "oversize") {
        const huge = await readWorkspaceText(fixtureDir, {
          path: "huge.md",
          maxFileBytes: 64,
        });
        expect(huge.complete).toBe(false);
      }

      if (evalCase.category === "revised") {
        const before = await readWorkspaceText(fixtureDir, { path: "new.md" });
        expect(before.excerpt).toContain("二次确认");
      }

      if (evalCase.category === "interrupt") {
        const dir = await mkdtemp(join(tmpdir(), "a02-interrupt-"));
        try {
          await writeInterrupt(dir, "sess-eval", {
            runId: `run-${evalCase.id}`,
            reason: "stopped",
            goal: "比较 old.md 和 new.md",
            evidenceVersions: { "old.md": "v1" },
            completedSteps: ["read_file:old.md"],
            todos: ["read new.md"],
            receipts: [
              { toolCallId: "t1", name: "read_file", status: "completed" },
            ],
            interruptedAt: "2026-12-27T00:00:00.000Z",
          });
          expect((await readInterrupt(dir, "sess-eval"))?.todos).toContain(
            "read new.md",
          );
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }

      if (evalCase.category === "conflict") {
        const text = await readFile(join(fixtureDir, "old.md"), "utf8");
        expect(text).toContain("必须登录");
        expect(text).toContain("允许匿名访问");
      }

      baseline.push({
        id: evalCase.id,
        category: evalCase.category,
        fixtureReady: true,
        liveEval: "incomplete",
        capability:
          evalCase.category === "missing" ||
          evalCase.category === "oversize" ||
          evalCase.category === "interrupt"
            ? "partial"
            : "fixture-only",
      });
    }

    await writeFile(
      join(repoRoot, "docs/eval/baseline.json"),
      `${JSON.stringify(
        {
          version: "2026-12-27",
          liveModel: "incomplete",
          cases: baseline,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  });
});
