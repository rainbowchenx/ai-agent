import { describe, expect, it } from "vitest";
import {
  createRunQueue,
  observeAgentQueues,
  rebuildAgentQueue,
} from "./run-queue.js";

function user(content: string) {
  return { role: "user" as const, content, timestamp: Date.now() };
}

describe("run queue ledger", () => {
  it("lists steer items before follow-up items", () => {
    const queue = createRunQueue();
    const follow = queue.enqueue({
      kind: "follow_up",
      message: user("later"),
      messageLineId: "m2",
      content: "later",
    });
    const steer = queue.enqueue({
      kind: "steer",
      message: user("now"),
      messageLineId: "m1",
      content: "now",
    });
    expect(queue.pendingItems().map((item) => item.id)).toEqual([
      steer.id,
      follow.id,
    ]);
  });

  it("marks the matching user message applied and drops it from pending", () => {
    const queue = createRunQueue();
    const message = user("now");
    const item = queue.enqueue({
      kind: "steer",
      message,
      messageLineId: "m1",
      content: "now",
    });
    expect(queue.markApplied(message)?.id).toBe(item.id);
    expect(queue.pendingItems()).toEqual([]);
    expect(queue.withdraw(item.id)).toBeUndefined();
  });

  it("rebuilds only the withdrawn kind and keeps remaining order", () => {
    const first = user("one");
    const second = user("two");
    const agent = {
      cleared: "" as string,
      steered: [] as unknown[],
      followed: [] as unknown[],
      clearSteeringQueue() {
        this.cleared = "steer";
      },
      clearFollowUpQueue() {
        this.cleared = "follow_up";
      },
      steer(message: unknown) {
        this.steered.push(message);
      },
      followUp(message: unknown) {
        this.followed.push(message);
      },
    };
    rebuildAgentQueue(agent as never, "follow_up", [second]);
    expect(agent.cleared).toBe("follow_up");
    expect(agent.followed).toEqual([second]);
    expect(agent.steered).toEqual([]);
    expect(first.content).toBe("one");
  });

  it("marks items applied when the live agent drains a queue", () => {
    const queue = createRunQueue();
    const message = user("drained");
    const item = queue.enqueue({
      kind: "follow_up",
      message,
      messageLineId: "m3",
      content: "drained",
    });
    const applied: string[] = [];
    queue.onApplied((entry) => {
      applied.push(entry.id);
    });
    const followUpQueue = {
      drain() {
        return [message];
      },
    };
    observeAgentQueues(
      {
        steeringQueue: { drain: () => [] },
        followUpQueue,
      } as never,
      queue,
    );
    expect(followUpQueue.drain()).toEqual([message]);
    expect(applied).toEqual([item.id]);
    expect(queue.pendingItems()).toEqual([]);
  });
});
