import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai";
import type { RunEvent } from "@agent2026/shared";
import { describe, expect, it } from "vitest";
import { PermissionBroker } from "../permissions/permission-broker.js";
import { runPiSession } from "./run-session.js";

function createFauxRuntime() {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  return { faux, models, model: faux.getModel() };
}

describe("runPiSession", () => {
  it("completes a faux hi/ok prompt and emits message_delta", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([fauxAssistantMessage("ok")]);

    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      messages: [],
      userText: "hi",
      tools: [],
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => {
        events.push(event);
      },
    });

    expect(result.reason).toBe("completed");
    expect(events.some((event) => event.type === "message_delta")).toBe(true);
    expect(events[0]).toMatchObject({
      type: "run_start",
      runId: "run-1",
      sessionId: "session-1",
    });
    expect(events.at(-1)).toEqual({
      type: "run_end",
      runId: "run-1",
      reason: "completed",
    });
  });

  it("returns stopped when the abort signal fires", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([fauxAssistantMessage("ok")]);

    const controller = new AbortController();
    controller.abort();

    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      messages: [],
      userText: "hi",
      tools: [],
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      signal: controller.signal,
      onEvent: (event) => {
        events.push(event);
      },
    });

    expect(result.reason).toBe("stopped");
    expect(events.at(-1)).toEqual({
      type: "run_end",
      runId: "run-1",
      reason: "stopped",
    });
  });

  it("aborts an in-flight prompt and returns stopped", async () => {
    const { faux, models, model } = createFauxRuntime();
    let releaseStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      releaseStarted = resolve;
    });
    faux.setResponses([
      async (_context, options) => {
        releaseStarted?.();
        await new Promise<void>((resolve) => {
          if (options?.signal?.aborted) {
            resolve();
            return;
          }
          options?.signal?.addEventListener("abort", () => resolve(), {
            once: true,
          });
        });
        return fauxAssistantMessage("late");
      },
    ]);

    const controller = new AbortController();
    const events: RunEvent[] = [];
    const pending = runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      messages: [],
      userText: "hi",
      tools: [],
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      signal: controller.signal,
      onEvent: (event) => {
        events.push(event);
      },
    });

    await started;
    controller.abort();
    const result = await pending;
    expect(result.reason).toBe("stopped");
    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      reason: "stopped",
    });
  });
});
