import type { Agent } from "@earendil-works/pi-agent-core";
import type { RunQueue } from "../pi/run-queue.js";

type LiveRun = {
  sessionId: string;
  agent?: Agent;
  queue?: RunQueue;
  acceptingQueue: boolean;
  interjectionInflight: number;
  interjectionIdleResolvers: Array<() => void>;
  interjectionTurn: Promise<unknown>;
};

export class RunHub {
  private readonly controllers = new Map<string, AbortController>();
  private readonly liveRuns = new Map<string, LiveRun>();

  private notifyInterjectionIdle(live: LiveRun): void {
    if (live.interjectionInflight === 0) {
      const resolvers = live.interjectionIdleResolvers.splice(0);
      for (const resolve of resolvers) {
        resolve();
      }
    }
  }

  create(runId: string, sessionId = ""): AbortController {
    const existing = this.controllers.get(runId);
    existing?.abort();
    const controller = new AbortController();
    this.controllers.set(runId, controller);
    this.liveRuns.set(runId, {
      sessionId,
      acceptingQueue: false,
      interjectionInflight: 0,
      interjectionIdleResolvers: [],
      interjectionTurn: Promise.resolve(),
    });
    return controller;
  }

  /** Atomically reserve a session slot or reject if another live run holds it. */
  reserve(runId: string, sessionId: string): AbortController | undefined {
    for (const live of this.liveRuns.values()) {
      if (live.sessionId === sessionId) {
        return undefined;
      }
    }
    const existing = this.controllers.get(runId);
    existing?.abort();
    const controller = new AbortController();
    this.controllers.set(runId, controller);
    this.liveRuns.set(runId, {
      sessionId,
      acceptingQueue: true,
      interjectionInflight: 0,
      interjectionIdleResolvers: [],
      interjectionTurn: Promise.resolve(),
    });
    return controller;
  }

  /** Serialize steer/follow_up persist+queue handling for one run. */
  withInterjection<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    const live = this.liveRuns.get(runId);
    if (!live) {
      return Promise.reject(new Error(`Unknown run: ${runId}`));
    }
    live.interjectionInflight += 1;
    const run = async (): Promise<T> => {
      try {
        return await fn();
      } finally {
        live.interjectionInflight = Math.max(0, live.interjectionInflight - 1);
        this.notifyInterjectionIdle(live);
      }
    };
    const next = live.interjectionTurn.then(run, run);
    live.interjectionTurn = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async waitInterjectionTurn(runId: string): Promise<void> {
    const live = this.liveRuns.get(runId);
    if (!live) {
      return;
    }
    await live.interjectionTurn;
  }

  /**
   * Reserve an in-flight steer/follow_up slot. Fails when the queue is closed.
   * Call {@link endInterjection} in `finally`.
   */
  beginInterjection(runId: string): boolean {
    const live = this.liveRuns.get(runId);
    if (!live?.acceptingQueue) {
      return false;
    }
    live.interjectionInflight += 1;
    return true;
  }

  endInterjection(runId: string): void {
    const live = this.liveRuns.get(runId);
    if (!live) {
      return;
    }
    live.interjectionInflight = Math.max(0, live.interjectionInflight - 1);
    this.notifyInterjectionIdle(live);
  }

  isRunAborted(runId: string): boolean {
    const controller = this.controllers.get(runId);
    return !controller || controller.signal.aborted;
  }

  canAcceptInterjection(runId: string, sessionId: string): boolean {
    const live = this.liveRuns.get(runId);
    if (!live?.acceptingQueue || live.sessionId !== sessionId || !live.agent) {
      return false;
    }
    return !this.isRunAborted(runId);
  }

  isInterjectionIdle(runId: string): boolean {
    const live = this.liveRuns.get(runId);
    return !live || live.interjectionInflight === 0;
  }

  async waitInterjectionsIdle(runId: string): Promise<void> {
    const live = this.liveRuns.get(runId);
    if (!live || live.interjectionInflight === 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      live.interjectionIdleResolvers.push(resolve);
    });
    return this.waitInterjectionsIdle(runId);
  }

  closeQueue(runId: string): void {
    const live = this.liveRuns.get(runId);
    if (live) {
      live.acceptingQueue = false;
    }
  }

  attachAgent(runId: string, agent: Agent): void {
    const live = this.liveRuns.get(runId);
    if (live) {
      live.agent = agent;
    }
  }

  attachQueue(runId: string, queue: RunQueue): void {
    const live = this.liveRuns.get(runId);
    if (live) {
      live.queue = queue;
    }
  }

  getLiveRun(runId: string): LiveRun | undefined {
    return this.liveRuns.get(runId);
  }

  findLiveRunBySession(sessionId: string): ({ runId: string } & LiveRun) | undefined {
    for (const [runId, live] of this.liveRuns) {
      if (live.sessionId === sessionId) {
        return { runId, ...live };
      }
    }
    return undefined;
  }

  abort(runId: string): boolean {
    const live = this.liveRuns.get(runId);
    this.closeQueue(runId);
    live?.agent?.clearAllQueues();
    live?.agent?.abort();
    const controller = this.controllers.get(runId);
    if (!controller) {
      return false;
    }
    controller.abort();
    return true;
  }

  forget(runId: string): void {
    this.controllers.delete(runId);
    this.liveRuns.delete(runId);
  }
}