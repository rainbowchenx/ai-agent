import { describe, expect, it } from "vitest";
import {
  collectSessionEvidence,
  collectSessionReport,
} from "./session-evidence.js";

describe("session evidence", () => {
  it("reconstructs evidence and a report from session messages", () => {
    const evidenceLine =
      'EVIDENCE {"sourceId":"src_old","path":"old.md","version":"sha256:1","startLine":1,"endLine":1,"complete":true,"excerpt":"old"}';
    const messages = [
      {
        id: "t1",
        role: "tool" as const,
        content: `${evidenceLine}\nold`,
        createdAt: "2026-12-27T00:00:00.000Z",
      },
      {
        id: "a1",
        role: "assistant" as const,
        content: [
          "对比完成",
          "```diff-report",
          JSON.stringify({
            goal: "找出变化",
            coverage: [{ path: "old.md", complete: true, sourceId: "src_old" }],
            diffs: [
              {
                id: "d1",
                summary: "标题变化",
                old: { sourceId: "src_old" },
                new: { sourceId: "src_missing" },
              },
            ],
            pending: [],
            next: [],
          }),
          "```",
        ].join("\n"),
        createdAt: "2026-12-27T00:00:01.000Z",
      },
    ];

    const evidence = collectSessionEvidence(messages);
    const report = collectSessionReport(messages, evidence);
    expect(evidence).toHaveLength(1);
    expect(report?.diffs[0]?.gap).toBe("missing_new");
    expect(report?.version).toMatch(/^rep_/);
  });
});
