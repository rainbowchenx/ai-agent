import { describe, expect, it } from "vitest";
import { RunHub } from "./run-hub.js";

describe("RunHub", () => {
  it("creates an AbortController and aborts it by runId", () => {
    const hub = new RunHub();
    const runId = "run-1";
    const controller = hub.create(runId);

    expect(controller.signal.aborted).toBe(false);
    expect(hub.abort(runId)).toBe(true);
    expect(controller.signal.aborted).toBe(true);
  });

  it("returns false when aborting an unknown or forgotten run", () => {
    const hub = new RunHub();
    expect(hub.abort("missing")).toBe(false);

    const runId = "run-2";
    hub.create(runId);
    hub.forget(runId);
    expect(hub.abort(runId)).toBe(false);
  });

  it("reports inflight interjections via isInterjectionIdle", () => {
    const hub = new RunHub();
    hub.reserve("run-inflight", "session-inflight");
    expect(hub.isInterjectionIdle("run-inflight")).toBe(true);
    expect(hub.beginInterjection("run-inflight")).toBe(true);
    expect(hub.isInterjectionIdle("run-inflight")).toBe(false);
    hub.endInterjection("run-inflight");
    expect(hub.isInterjectionIdle("run-inflight")).toBe(true);
  });

  it("closes the queue when aborting a live run", () => {
    const hub = new RunHub();
    expect(hub.reserve("run-abort-queue", "session-abort")).toBeDefined();
    hub.abort("run-abort-queue");
    expect(hub.beginInterjection("run-abort-queue")).toBe(false);
  });

  it("rejects interjections after abort via canAcceptInterjection", () => {
    const hub = new RunHub();
    hub.reserve("run-abort-accept", "session-abort-accept");
    hub.attachAgent("run-abort-accept", {
      clearAllQueues: () => undefined,
      abort: () => undefined,
    } as never);
    expect(hub.canAcceptInterjection("run-abort-accept", "session-abort-accept")).toBe(
      true,
    );
    hub.abort("run-abort-accept");
    expect(hub.canAcceptInterjection("run-abort-accept", "session-abort-accept")).toBe(
      false,
    );
  });

  it("rejects interjection after the queue is closed", () => {
    const hub = new RunHub();
    hub.reserve("run-4", "session-4");
    expect(hub.beginInterjection("run-4")).toBe(true);
    hub.endInterjection("run-4");
    hub.closeQueue("run-4");
    expect(hub.beginInterjection("run-4")).toBe(false);
  });

  it("counts queued withInterjection handlers as inflight", async () => {
    const hub = new RunHub();
    hub.reserve("run-queue-inflight", "session-queue-inflight");
    let releaseFirst: () => void = () => undefined;
    const firstBlocked = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = hub.withInterjection("run-queue-inflight", async () => {
      await firstBlocked;
    });
    expect(hub.isInterjectionIdle("run-queue-inflight")).toBe(false);
    const second = hub.withInterjection("run-queue-inflight", async () => undefined);
    expect(hub.isInterjectionIdle("run-queue-inflight")).toBe(false);
    releaseFirst();
    await Promise.all([first, second]);
    expect(hub.isInterjectionIdle("run-queue-inflight")).toBe(true);
  });

  it("withInterjection runs handlers one at a time per run", async () => {
    const hub = new RunHub();
    hub.reserve("run-serial", "session-serial");
    const order: number[] = [];
    await Promise.all([
      hub.withInterjection("run-serial", async () => {
        order.push(1);
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push(2);
      }),
      hub.withInterjection("run-serial", async () => {
        order.push(3);
      }),
    ]);
    expect(order).toEqual([1, 2, 3]);
  });

  it("reserve rejects a second live run for the same session", () => {
    const hub = new RunHub();
    expect(hub.reserve("run-a", "session-1")).toBeDefined();
    expect(hub.reserve("run-b", "session-1")).toBeUndefined();
    expect(hub.reserve("run-c", "session-2")).toBeDefined();
  });

  it("clears queued messages when aborting a live agent", () => {
    const hub = new RunHub();
    const runId = "run-3";
    hub.create(runId, "session-3");
    const cleared: string[] = [];
    hub.attachAgent(runId, {
      clearAllQueues: () => {
        cleared.push("queues");
      },
      abort: () => {
        cleared.push("abort");
      },
    } as never);
    expect(hub.abort(runId)).toBe(true);
    expect(cleared).toEqual(["queues", "abort"]);
  });
});
