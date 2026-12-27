import type { RunStatus } from "./apply-run-event";

type CompactInput = {
  selectedSessionId: string | null;
  status: RunStatus;
  userTurnCount: number;
  compactLocked?: boolean;
  compacting?: boolean;
};

export function countUserTurns(
  items: Array<{ kind: string }>,
): number {
  return items.filter((item) => item.kind === "user").length;
}

export function canShowCompact(input: CompactInput): boolean {
  return Boolean(
    input.selectedSessionId &&
      input.status !== "running" &&
      !input.compacting,
  );
}

export function canRunCompact(input: CompactInput): boolean {
  if (!canShowCompact(input) || input.compactLocked) {
    return false;
  }
  return input.userTurnCount > 4;
}

export function compactHint(input: CompactInput): string | null {
  if (!canShowCompact(input) || canRunCompact(input)) {
    return null;
  }
  if (input.compactLocked) {
    return "请先再发一轮后再压缩";
  }
  return `再完成 ${5 - input.userTurnCount} 轮对话后可压缩`;
}
