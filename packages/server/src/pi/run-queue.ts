import type { Agent, AgentMessage } from "@earendil-works/pi-agent-core";
import type { ImageAttachment, QueueItem } from "@agent2026/shared";

export type QueueKind = QueueItem["kind"];

export type PendingQueueEntry = QueueItem & {
  message: AgentMessage;
  messageLineId: string;
};

type EnqueueInput = {
  kind: QueueKind;
  message: AgentMessage;
  messageLineId: string;
  content: string;
  images?: ImageAttachment[];
};

type DrainableQueue = {
  drain: () => AgentMessage[];
};

export type RunQueue = {
  enqueue: (input: EnqueueInput) => QueueItem;
  pendingItems: () => QueueItem[];
  pendingMessages: (kind: QueueKind) => AgentMessage[];
  markApplied: (message: AgentMessage) => QueueItem | undefined;
  withdraw: (itemId: string) => PendingQueueEntry | undefined;
  restore: (entry: PendingQueueEntry) => QueueItem;
  onApplied: (listener: (item: QueueItem) => void) => void;
};

function toQueueItem(entry: PendingQueueEntry): QueueItem {
  return {
    id: entry.id,
    kind: entry.kind,
    content: entry.content,
    ...(entry.images && entry.images.length > 0 ? { images: entry.images } : {}),
  };
}

export function createRunQueue(): RunQueue {
  const pending: PendingQueueEntry[] = [];
  const appliedListeners: Array<(item: QueueItem) => void> = [];

  const findPendingIndex = (itemId: string): number =>
    pending.findIndex((entry) => entry.id === itemId);

  return {
    enqueue(input) {
      const entry: PendingQueueEntry = {
        id: crypto.randomUUID(),
        kind: input.kind,
        content: input.content,
        message: input.message,
        messageLineId: input.messageLineId,
        ...(input.images && input.images.length > 0
          ? { images: input.images }
          : {}),
      };
      pending.push(entry);
      return toQueueItem(entry);
    },
    pendingItems() {
      return [
        ...pending.filter((entry) => entry.kind === "steer"),
        ...pending.filter((entry) => entry.kind === "follow_up"),
      ].map(toQueueItem);
    },
    pendingMessages(kind) {
      return pending
        .filter((entry) => entry.kind === kind)
        .map((entry) => entry.message);
    },
    markApplied(message) {
      const index = pending.findIndex((entry) => entry.message === message);
      if (index < 0) {
        return undefined;
      }
      const [entry] = pending.splice(index, 1);
      if (!entry) {
        return undefined;
      }
      const item = toQueueItem(entry);
      for (const listener of appliedListeners) {
        listener(item);
      }
      return item;
    },
    withdraw(itemId) {
      const index = findPendingIndex(itemId);
      if (index < 0) {
        return undefined;
      }
      const [entry] = pending.splice(index, 1);
      return entry;
    },
    restore(entry) {
      pending.push(entry);
      return toQueueItem(entry);
    },
    onApplied(listener) {
      appliedListeners.push(listener);
    },
  };
}

export function observeAgentQueues(agent: Agent, queue: RunQueue): void {
  const live = agent as Agent & {
    steeringQueue: DrainableQueue;
    followUpQueue: DrainableQueue;
  };
  wrapDrain(live.steeringQueue, queue);
  wrapDrain(live.followUpQueue, queue);
}

function wrapDrain(target: DrainableQueue, queue: RunQueue): void {
  const original = target.drain.bind(target);
  target.drain = () => {
    const drained = original();
    for (const message of drained) {
      queue.markApplied(message);
    }
    return drained;
  };
}

export function rebuildAgentQueue(
  agent: Pick<
    Agent,
    "clearSteeringQueue" | "clearFollowUpQueue" | "steer" | "followUp"
  >,
  kind: QueueKind,
  messages: AgentMessage[],
): void {
  if (kind === "steer") {
    agent.clearSteeringQueue();
    for (const message of messages) {
      agent.steer(message);
    }
    return;
  }
  agent.clearFollowUpQueue();
  for (const message of messages) {
    agent.followUp(message);
  }
}
