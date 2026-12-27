import { describe, expect, it } from "vitest";
import { AskUserBroker } from "./ask-user-broker.js";

const baseInput = {
  requestId: "ask-1",
  sessionId: "session-1",
  runId: "run-1",
};

describe("AskUserBroker", () => {
  it("resolves wait with the submitted answer", async () => {
    const broker = new AskUserBroker();
    const waitPromise = broker.wait(baseInput);

    expect(broker.respond({ requestId: "ask-1", answer: "继续改文档" })).toBe(
      true,
    );
    await expect(waitPromise).resolves.toBe("继续改文档");
  });

  it("returns false when responding to an unknown request id", () => {
    const broker = new AskUserBroker();
    expect(broker.respond({ requestId: "missing", answer: "no" })).toBe(false);
  });

  it("cancelRun rejects pending waits for that run with AbortError", async () => {
    const broker = new AskUserBroker();
    const waitPromise = broker.wait(baseInput);

    broker.cancelRun("run-1");

    await expect(waitPromise).rejects.toMatchObject({ name: "AbortError" });
    expect(broker.respond({ requestId: "ask-1", answer: "x" })).toBe(false);
  });

  it("rejects wait when signal aborts after registration", async () => {
    const broker = new AskUserBroker();
    const controller = new AbortController();
    const waitPromise = broker.wait(baseInput, controller.signal);

    controller.abort();

    await expect(waitPromise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects wait when the answer times out", async () => {
    const broker = new AskUserBroker();
    await expect(broker.wait(baseInput, undefined, 20)).rejects.toThrow(
      /用户未在时限内回答/,
    );
  });
});
