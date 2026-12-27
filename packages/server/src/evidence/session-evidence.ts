import type { DiffReportView, EvidenceRef, MessageDto } from "@agent2026/shared";
import { parseDiffReport, parseEvidenceLines } from "@agent2026/shared";

export function collectSessionEvidence(messages: MessageDto[]): EvidenceRef[] {
  const refs: EvidenceRef[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    if (message.role !== "tool") {
      continue;
    }
    for (const ref of parseEvidenceLines(message.content)) {
      if (seen.has(ref.sourceId)) {
        continue;
      }
      seen.add(ref.sourceId);
      refs.push(ref);
    }
  }
  return refs;
}

export function collectSessionReport(
  messages: MessageDto[],
  evidence: EvidenceRef[],
): DiffReportView | undefined {
  const known = new Set(evidence.map((item) => item.sourceId));
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "assistant") {
      continue;
    }
    const report = parseDiffReport(message.content, known);
    if (report) {
      return report;
    }
  }
  return undefined;
}
