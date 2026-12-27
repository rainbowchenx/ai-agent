import type { RunStatus } from "./apply-run-event";

export function countUserTurns(
  items: Array<{ kind: string }>,
): number {
  return items.filter((item) => item.kind === "user").length;
}

export function canShowCompact(input: {
  selectedSessionId: string | null;
  status: RunStatus;
  userTurnCount: number;
  compactLocked?: boolean;
  compacting?: boolean;
}): boolean {
  if (!input.selectedSessionId || input.status === "running" || input.compacting) {
    return false;
  }
  if (input.compactLocked) {
    return false;
  }
  return input.userTurnCount > 4;
}
