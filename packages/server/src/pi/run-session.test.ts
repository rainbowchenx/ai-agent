import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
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

function allowPermissionRequests(
  broker: PermissionBroker,
  events: RunEvent[],
): (event: RunEvent) => void {
  return (event) => {
    events.push(event);
    if (event.type === "permission_request") {
      queueMicrotask(() => {
        broker.respond({ requestId: event.requestId, allow: true });
      });
    }
  };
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
      detail: "achieved",
      taskOutcome: "achieved",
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
      detail: "stopped",
      taskOutcome: "unverifiable",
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

    const broker = new PermissionBroker();
    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      messages: [],
      userText: "use echo",
      tools: [echoTool],
      permissions: { mode: "default", allowlist: [] },
      broker,
      sessionId: "session-1",
      runId: "run-1",
      onEvent: allowPermissionRequests(broker, events),
    });

    expect(result.reason).toBe("completed");
    const permissionAt = events.findIndex(
      (event) => event.type === "permission_request",
    );
    const toolStartAt = events.findIndex((event) => event.type === "tool_start");
    expect(permissionAt).toBeGreaterThanOrEqual(0);
    expect(toolStartAt).toBeGreaterThan(permissionAt);
    expect(events[toolStartAt]).toMatchObject({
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

  it("emits thinking_delta when the faux model reasons", async () => {
    const faux = fauxProvider({
      models: [{ id: "faux-1", reasoning: true }],
    });
    const models = createModels();
    models.setProvider(faux.provider);
    faux.setResponses([
      fauxAssistantMessage([fauxThinking("先看问题"), fauxText("ok")]),
    ]);
    const events: RunEvent[] = [];
    await runPiSession({
      models,
      model: faux.getModel(),
      systemPrompt: "You are helpful.",
      userText: "hi",
      thinkingLevel: "low",
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => events.push(event),
    });
    expect(events.some((event) => event.type === "thinking_delta")).toBe(true);
  });

  it("fails a non-off thinking level before run_start when the model cannot reason", async () => {
    const { models, model } = createFauxRuntime();
    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      userText: "hi",
      thinkingLevel: "low",
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => events.push(event),
    });
    expect(result.reason).toBe("error");
    expect(events.some((event) => event.type === "run_start")).toBe(false);
    expect(
      events.some(
        (event) => event.type === "error" && /不支持该思考强度/.test(event.message),
      ),
    ).toBe(true);
  });

  it("fails image input before run_start when the model cannot see images", async () => {
    const faux = fauxProvider({
      models: [{ id: "faux-1", input: ["text"] }],
    });
    const models = createModels();
    models.setProvider(faux.provider);
    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model: faux.getModel(),
      systemPrompt: "You are helpful.",
      userText: "看图",
      images: [
        {
          mimeType: "image/png",
          data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        },
      ],
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => events.push(event),
    });
    expect(result.reason).toBe("error");
    expect(events.some((event) => event.type === "run_start")).toBe(false);
    expect(
      events.some(
        (event) => event.type === "error" && /不支持图片输入/.test(event.message),
      ),
    ).toBe(true);
  });

  it("keeps the agent alive until a follow-up queued during prompt settles", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([
      fauxAssistantMessage("first"),
      fauxAssistantMessage("later"),
    ]);
    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      userText: "hi",
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onAgent: (agent) => {
        agent.followUp({
          role: "user",
          content: "continue",
          timestamp: Date.now(),
        });
      },
      onEvent: (event) => events.push(event),
    });
    expect(result.reason).toBe("completed");
    expect(
      events
        .filter((event) => event.type === "message_delta")
        .map((event) => (event.type === "message_delta" ? event.delta : ""))
        .join(""),
    ).toContain("later");
  });

  it("continues from a trailing user message without adding a new prompt", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([fauxAssistantMessage("continued")]);
    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      messages: [{ role: "user", content: "hi", timestamp: Date.now() }],
      userText: "",
      mode: "continue",
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-continue",
      onEvent: (event) => events.push(event),
    });
    expect(result.reason).toBe("completed");
    expect(
      result.messages.filter((message) => message.role === "user"),
    ).toHaveLength(1);
    expect(
      events
        .filter((event) => event.type === "message_delta")
        .map((event) => (event.type === "message_delta" ? event.delta : ""))
        .join(""),
    ).toContain("continued");
  });

  it("closes the interjection queue when the session throws", async () => {
    const { models } = createFauxRuntime();
    let closed = false;
    const result = await runPiSession({
      models,
      modelRef: "missing/model",
      systemPrompt: "You are helpful.",
      userText: "hi",
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onQueueClosed: () => {
        closed = true;
      },
      onEvent: () => undefined,
    });
    expect(result.reason).toBe("error");
    expect(closed).toBe(true);
  });

  it("marks maxTurns exhaustion after a tool call as partial", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("echo", { text: "hi" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("should-not-run"),
    ]);

    const broker = new PermissionBroker();
    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      userText: "use echo",
      tools: [echoTool],
      permissions: { mode: "default", allowlist: [] },
      broker,
      sessionId: "session-1",
      runId: "run-1",
      maxTurns: 1,
      onEvent: allowPermissionRequests(broker, events),
    });

    expect(result.reason).toBe("completed");
    expect(events.some((event) => event.type === "tool_end")).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      reason: "completed",
      detail: "budget_exhausted",
      taskOutcome: "partial",
    });
  });

  it("marks the last allowed turn as achieved when the assistant finishes", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("echo", { text: "hi" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("done"),
    ]);

    const broker = new PermissionBroker();
    const events: RunEvent[] = [];
    const result = await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      userText: "use echo",
      tools: [echoTool],
      permissions: { mode: "default", allowlist: [] },
      broker,
      sessionId: "session-1",
      runId: "run-1",
      maxTurns: 2,
      onEvent: allowPermissionRequests(broker, events),
    });

    expect(result.reason).toBe("completed");
    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      reason: "completed",
      detail: "achieved",
      taskOutcome: "achieved",
    });
  });

  it("marks a denied tool as needs_input even if the run completes", async () => {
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
      userText: "use echo",
      tools: [echoTool],
      permissions: { mode: "allowlist", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => events.push(event),
    });

    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      reason: "completed",
      detail: "tool_denied",
      taskOutcome: "needs_input",
    });
  });

  it("marks a missing file tool error as missing_material", async () => {
    const { mkdtemp } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { createBuiltinAgentTools } = await import("./builtin-tools.js");
    const workspaceRoot = await mkdtemp(join(tmpdir(), "pi-missing-file-"));
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([
      fauxAssistantMessage(
        [fauxToolCall("read_file", { path: "missing.txt" })],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage("file was missing"),
    ]);

    const events: RunEvent[] = [];
    await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      userText: "read missing.txt",
      tools: createBuiltinAgentTools(workspaceRoot, ["read_file"]),
      permissions: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => events.push(event),
    });

    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      reason: "completed",
      detail: "missing_material",
      taskOutcome: "partial",
    });
  });

  it("stops a run that repeats the same tool call without progress", async () => {
    const { faux, models, model } = createFauxRuntime();
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("echo", { text: "same" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage([fauxToolCall("echo", { text: "same" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage([fauxToolCall("echo", { text: "same" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("should-not-run"),
    ]);
    const events: RunEvent[] = [];
    const broker = new PermissionBroker();
    await runPiSession({
      models,
      model,
      systemPrompt: "You are helpful.",
      userText: "repeat echo",
      tools: [echoTool],
      permissions: { mode: "default", allowlist: [] },
      broker,
      sessionId: "session-1",
      runId: "run-noprogress",
      maxTurns: 8,
      noProgressLimit: 3,
      onEvent: allowPermissionRequests(broker, events),
    });
    expect(events.some((event) => event.type === "error")).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      reason: "error",
    });
  });
});
