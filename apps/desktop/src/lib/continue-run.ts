import type { RunStatus } from "./apply-run-event";

export function canShowContinue(input: {
  selectedSessionId: string | null;
  status: RunStatus;
  latestRunStatus?: "running" | "completed" | "stopped" | "error";
}): boolean {
  if (!input.selectedSessionId || input.status === "running") {
    return false;
  }
  if (input.status === "error" || input.status === "stopped") {
    return true;
  }
  return (
    input.status === "idle" &&
    (input.latestRunStatus === "error" || input.latestRunStatus === "stopped")
  );
}
