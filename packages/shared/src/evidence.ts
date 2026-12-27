export type EvidenceRef = {
  sourceId: string;
  path: string;
  version: string;
  startLine: number;
  endLine: number;
  complete: boolean;
  excerpt: string;
};

export type DiffReportCoverage = {
  path: string;
  complete: boolean;
  sourceId?: string;
  note?: string;
};

export type DiffReportItem = {
  id: string;
  summary: string;
  old?: { sourceId: string };
  new?: { sourceId: string };
  impact?: string;
  status?: "confirmed" | "inferred" | "pending";
  gap?: "missing_old" | "missing_new" | "missing_both";
};

export type DiffReportView = {
  goal: string;
  coverage: DiffReportCoverage[];
  diffs: DiffReportItem[];
  pending: string[];
  next: string[];
  malformed: boolean;
  raw: string;
  version: string;
};

import { reportVersion } from "./report-markdown.js";

const EVIDENCE_LINE = /^EVIDENCE\s+(\{.*\})\s*$/;
const REPORT_FENCE = /```diff-report\s*([\s\S]*?)```/;

export function parseEvidenceLines(text: string): EvidenceRef[] {
  const refs: EvidenceRef[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(EVIDENCE_LINE);
    if (!match?.[1]) {
      continue;
    }
    try {
      const parsed = JSON.parse(match[1]) as Partial<EvidenceRef>;
      if (
        typeof parsed.sourceId === "string" &&
        typeof parsed.path === "string" &&
        typeof parsed.version === "string" &&
        typeof parsed.startLine === "number" &&
        typeof parsed.endLine === "number" &&
        typeof parsed.complete === "boolean" &&
        typeof parsed.excerpt === "string"
      ) {
        refs.push({
          sourceId: parsed.sourceId,
          path: parsed.path,
          version: parsed.version,
          startLine: parsed.startLine,
          endLine: parsed.endLine,
          complete: parsed.complete,
          excerpt: parsed.excerpt,
        });
      }
    } catch {
      // skip malformed evidence lines
    }
  }
  return refs;
}

export function stripDiffReportFence(text: string): string {
  return text.replace(REPORT_FENCE, "").trim();
}

export function parseDiffReport(
  text: string,
  knownSourceIds: Set<string>,
): DiffReportView | undefined {
  const match = text.match(REPORT_FENCE);
  if (!match) {
    return undefined;
  }
  const raw = text;
  const body = match[1]?.trim() ?? "";
  try {
    const parsed = JSON.parse(body) as {
      goal?: unknown;
      coverage?: unknown;
      diffs?: unknown;
      pending?: unknown;
      next?: unknown;
    };
    const coverage = Array.isArray(parsed.coverage)
      ? parsed.coverage.flatMap((item) => {
          if (!item || typeof item !== "object") {
            return [];
          }
          const row = item as DiffReportCoverage;
          if (typeof row.path !== "string") {
            return [];
          }
          return [
            {
              path: row.path,
              complete: row.complete !== false,
              ...(typeof row.sourceId === "string" ? { sourceId: row.sourceId } : {}),
              ...(typeof row.note === "string" ? { note: row.note } : {}),
            },
          ];
        })
      : [];
    const diffs = Array.isArray(parsed.diffs)
      ? parsed.diffs.flatMap((item) => normalizeDiff(item, knownSourceIds))
      : [];
    const report = {
      goal: typeof parsed.goal === "string" ? parsed.goal : "",
      coverage,
      diffs,
      pending: stringList(parsed.pending),
      next: stringList(parsed.next),
      malformed: false,
      raw,
    };
    return { ...report, version: reportVersion(report) };
  } catch {
    const report = {
      goal: "",
      coverage: [],
      diffs: [],
      pending: [],
      next: [],
      malformed: true,
      raw,
    };
    return { ...report, version: reportVersion(report) };
  }
}

function normalizeDiff(
  item: unknown,
  knownSourceIds: Set<string>,
): DiffReportItem[] {
  if (!item || typeof item !== "object") {
    return [];
  }
  const row = item as {
    id?: unknown;
    summary?: unknown;
    old?: { sourceId?: unknown };
    new?: { sourceId?: unknown };
    impact?: unknown;
    status?: unknown;
  };
  if (typeof row.id !== "string" || typeof row.summary !== "string" || !row.summary.trim()) {
    return [];
  }
  const oldId =
    typeof row.old?.sourceId === "string" ? row.old.sourceId : undefined;
  const newId =
    typeof row.new?.sourceId === "string" ? row.new.sourceId : undefined;
  const oldOk = Boolean(oldId && knownSourceIds.has(oldId));
  const newOk = Boolean(newId && knownSourceIds.has(newId));
  let gap: DiffReportItem["gap"];
  if (!oldOk && !newOk) {
    gap = "missing_both";
  } else if (!oldOk) {
    gap = "missing_old";
  } else if (!newOk) {
    gap = "missing_new";
  }
  return [
    {
      id: row.id,
      summary: row.summary,
      ...(oldOk && oldId ? { old: { sourceId: oldId } } : {}),
      ...(newOk && newId ? { new: { sourceId: newId } } : {}),
      ...(typeof row.impact === "string" ? { impact: row.impact } : {}),
      ...(row.status === "confirmed" ||
      row.status === "inferred" ||
      row.status === "pending"
        ? { status: row.status }
        : {}),
      ...(gap ? { gap } : {}),
    },
  ];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}
