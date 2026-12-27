export type LedgerEntry = {
  sessionId: string;
  runId?: string;
  status: "running" | "completed" | "stopped" | "error" | "duplicate";
};

export class RequestLedger {
  private readonly entries = new Map<string, LedgerEntry>();

  claim(requestId: string, sessionId: string): "accepted" | "duplicate" {
    const existing = this.entries.get(requestId);
    if (existing) {
      return "duplicate";
    }
    this.entries.set(requestId, { sessionId, status: "running" });
    return "accepted";
  }

  finish(
    requestId: string | undefined,
    status: LedgerEntry["status"],
    runId?: string,
  ): void {
    if (!requestId) {
      return;
    }
    const existing = this.entries.get(requestId);
    if (!existing) {
      return;
    }
    this.entries.set(requestId, { ...existing, status, runId });
  }

  get(requestId: string): LedgerEntry | undefined {
    return this.entries.get(requestId);
  }
}
