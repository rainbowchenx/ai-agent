import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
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

const echoTool: AgentTool = {
  name: "echo",
  label: "Echo",
  description: "Echo text back.",
  parameters: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  execute: async (_toolCallId, params) => ({
    content: [{ type: "text", text: String((params as { text?: string }).text ?? "") }],
    details: undefined,
  }),
};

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

  it("emits tool_start only after permission allows a tool call", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("echo", { text: "hi" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("done"),
    ]);

    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      messages: [],
      userText: "use echo",
      tools: [echoTool],
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => {
        events.push(event);
      },
    });

    expect(result.reason).toBe("completed");
    const toolStart = events.find((event) => event.type === "tool_start");
    expect(toolStart).toMatchObject({
      type: "tool_start",
      runId: "run-1",
      name: "echo",
      arguments: { text: "hi" },
    });
    expect(
      events.some(
        (event) => event.type === "tool_end" && event.name === "echo",
      ),
    ).toBe(true);
  });

  it("does not emit tool_start when permission denies the tool", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("echo", { text: "hi" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("sorry"),
    ]);

    const events: RunEvent[] = [];
    await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      messages: [],
      userText: "use echo",
      tools: [echoTool],
      permissions: { mode: "allowlist", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => {
        events.push(event);
      },
    });

    expect(events.some((event) => event.type === "tool_start")).toBe(false);
  });

  it("asks and finishes each tool before the next ask_all confirmation", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall("echo", { text: "one" }, { id: "call-1" }),
          fauxToolCall("echo", { text: "two" }, { id: "call-2" }),
        ],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage("done"),
    ]);

    const broker = new PermissionBroker();
    const events: RunEvent[] = [];
    const pending = runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      messages: [],
      userText: "use echo twice",
      tools: [echoTool],
      permissions: { mode: "ask_all", allowlist: [] },
      broker,
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => {
        events.push(event);
        if (event.type === "permission_request") {
          queueMicrotask(() => {
            broker.respond({ requestId: event.requestId, allow: true });
          });
        }
      },
    });

    const result = await pending;
    expect(result.reason).toBe("completed");
    const interesting = events
      .filter((event) =>
        ["permission_request", "tool_start", "tool_end"].includes(event.type),
      )
      .map((event) => event.type);
    expect(interesting).toEqual([
      "permission_request",
      "tool_start",
      "tool_end",
      "permission_request",
      "tool_start",
      "tool_end",
    ]);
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
