const DEFAULT_ASK_USER_TIMEOUT_MS = 300_000;

type PendingEntry = {
  sessionId: string;
  runId: string;
  resolve: (answer: string) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
};

function createAbortError(): Error {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

export class AskUserBroker {
  private pending = new Map<string, PendingEntry>();

  wait(
    input: {
      requestId: string;
      sessionId: string;
      runId: string;
    },
    signal?: AbortSignal,
    timeoutMs = DEFAULT_ASK_USER_TIMEOUT_MS,
  ): Promise<string> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    return new Promise((resolve, reject) => {
      let settled = false;

      const finish = (settle: (value: string) => void, value: string): void => {
        if (settled) {
          return;
        }
        settled = true;
        this.pending.delete(input.requestId);
        cleanup();
        settle(value);
      };

      const fail = (error: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        this.pending.delete(input.requestId);
        cleanup();
        reject(error);
      };

      const onAbort = (): void => {
        fail(createAbortError());
      };
      const timer = setTimeout(() => {
        fail(new Error("用户未在时限内回答"));
      }, timeoutMs);

      const cleanup = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };

      signal?.addEventListener("abort", onAbort, { once: true });

      this.pending.set(input.requestId, {
        sessionId: input.sessionId,
        runId: input.runId,
        resolve: (answer) => finish(resolve, answer),
        reject: fail,
        cleanup,
      });
    });
  }

  respond(input: { requestId: string; answer: string }): boolean {
    const entry = this.pending.get(input.requestId);
    if (!entry) {
      return false;
    }
    const answer = input.answer.trim();
    if (!answer) {
      return false;
    }
    entry.resolve(answer.slice(0, 4000));
    return true;
  }

  cancelRun(runId: string): void {
    for (const [requestId, entry] of this.pending) {
      if (entry.runId !== runId) {
        continue;
      }
      this.pending.delete(requestId);
      entry.cleanup();
      entry.reject(createAbortError());
    }
  }
}
