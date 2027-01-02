const DEFAULT_CONFIRM_TIMEOUT_MS = 300_000;

export type PendingPackageConfirm = {
  requestId: string;
  sessionId: string;
  title: string;
  message: string;
};

type PendingEntry = PendingPackageConfirm & {
  resolve: (allow: boolean) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class PackageConfirmBroker {
  private pending = new Map<string, PendingEntry>();

  constructor(private readonly timeoutMs = DEFAULT_CONFIRM_TIMEOUT_MS) {}

  wait(
    sessionId: string | undefined,
    title: string,
    message?: string,
  ): Promise<boolean> {
    if (!sessionId) {
      return Promise.resolve(false);
    }
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve(false);
      }, this.timeoutMs);
      this.pending.set(requestId, {
        requestId,
        sessionId,
        title,
        message: message ?? "",
        resolve,
        timer,
      });
    });
  }

  list(sessionId: string): PendingPackageConfirm[] {
    return [...this.pending.values()]
      .filter((entry) => entry.sessionId === sessionId)
      .map(({ requestId, sessionId: sid, title, message }) => ({
        requestId,
        sessionId: sid,
        title,
        message,
      }));
  }

  respond(input: { requestId: string; allow: boolean }): boolean {
    const entry = this.pending.get(input.requestId);
    if (!entry) {
      return false;
    }
    clearTimeout(entry.timer);
    this.pending.delete(input.requestId);
    entry.resolve(Boolean(input.allow));
    return true;
  }

  cancelSession(sessionId: string): void {
    for (const [requestId, entry] of this.pending) {
      if (entry.sessionId !== sessionId) {
        continue;
      }
      clearTimeout(entry.timer);
      this.pending.delete(requestId);
      entry.resolve(false);
    }
  }
}
