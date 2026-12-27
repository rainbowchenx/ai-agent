import { describe, expect, it } from "vitest";
import {
  parseDiffReport,
  parseEvidenceLines,
  stripDiffReportFence,
} from "./evidence.js";

describe("evidence helpers", () => {
  it("parses evidence lines from tool results", () => {
    const refs = parseEvidenceLines(
      [
        'EVIDENCE {"sourceId":"src_abc","path":"a.md","version":"sha256:1","startLine":1,"endLine":2,"complete":true,"excerpt":"hi"}',
        "hi",
      ].join("\n"),
    );
    expect(refs).toEqual([
      {
        sourceId: "src_abc",
        path: "a.md",
        version: "sha256:1",
        startLine: 1,
        endLine: 2,
        complete: true,
        excerpt: "hi",
      },
    ]);
  });

  it("keeps valid report items when json is partial", () => {
    const report = parseDiffReport(
      [
        "对比完成",
        "```diff-report",
        JSON.stringify({
          goal: "找出权限变化",
          coverage: [{ path: "old.md", complete: true, sourceId: "src_old" }],
          diffs: [
            {
              id: "d1",
              summary: "新增确认",
              old: { sourceId: "src_old" },
              new: { sourceId: "src_new" },
            },
            { id: "d2", summary: "" },
          ],
          pending: ["缺新版目录"],
          next: ["核对权限卡"],
        }),
        "```",
      ].join("\n"),
      new Set(["src_old"]),
    );

    expect(report?.goal).toBe("找出权限变化");
    expect(report?.diffs).toHaveLength(1);
    expect(report?.diffs[0]?.gap).toBe("missing_new");
    expect(report?.malformed).toBe(false);
    expect(report?.version).toMatch(/^rep_/);
  });

  it("marks malformed reports and keeps the original answer", () => {
    const text = "结论如下\n```diff-report\n{not json\n```";
    const report = parseDiffReport(text, new Set());
    expect(report?.malformed).toBe(true);
    expect(report?.raw).toContain("结论如下");
    expect(stripDiffReportFence(text)).toBe("结论如下");
  });
});
