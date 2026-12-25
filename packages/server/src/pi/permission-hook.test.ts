import type { BeforeToolCallContext } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { RunEvent } from "@agent2026/shared";
import { describe, expect, it } from "vitest";
import { PermissionBroker } from "../permissions/permission-broker.js";
import { createBeforeToolCall } from "./permission-hook.js";

function toolContext(
  name: string,
  args: { path: string } = { path: "a.txt" },
): BeforeToolCallContext {
  const assistantMessage = fauxAssistantMessage([
    {
      type: "toolCall",
      id: "call-1",
      name,
      arguments: args,
    },
  ]);
  return {
    assistantMessage,
    toolCall: {
      type: "toolCall",
      id: "call-1",
      name,
      arguments: args,
    },
    args,
    context: { messages: [assistantMessage] },
  };
}

describe("createBeforeToolCall", () => {
  it("blocks allowlist misses with a deny reason", async () => {
    const beforeToolCall = createBeforeToolCall({
      policy: { mode: "allowlist", allowlist: ["http_fetch"] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      onEvent: () => undefined,
    });

    await expect(
      beforeToolCall(toolContext("read_file", { path: "a.txt" })),
    ).resolves.toEqual({
      block: true,
      reason: "Permission denied for tool: read_file",
    });
  });

  it("emits permission_request and waits for the broker in ask_all", async () => {
    const broker = new PermissionBroker();
    const events: RunEvent[] = [];
    const beforeToolCall = createBeforeToolCall({
      policy: { mode: "ask_all", allowlist: [] },
      broker,
      sessionId: "session-1",
      runId: "run-1",
      onEvent: (event) => {
        events.push(event);
      },
    });

    const pending = beforeToolCall(
      toolContext("read_file", { path: "a.txt" }),
    );

    await viWaitForEvent(events);
    const request = events.find((event) => event.type === "permission_request");
    expect(request).toMatchObject({
      type: "permission_request",
      runId: "run-1",
      toolName: "read_file",
      arguments: { path: "a.txt" },
    });
    if (request?.type !== "permission_request") {
      throw new Error("missing permission_request");
    }
    expect(broker.respond({ requestId: request.requestId, allow: true })).toBe(
      true,
    );
    await expect(pending).resolves.toBeUndefined();
  });

  it("blocks further calls after maxToolCalls with Tool call limit exceeded", async () => {
    const beforeToolCall = createBeforeToolCall({
      policy: { mode: "default", allowlist: [] },
      broker: new PermissionBroker(),
      sessionId: "session-1",
      runId: "run-1",
      maxToolCalls: 1,
      onEvent: () => undefined,
    });

    await expect(
      beforeToolCall(toolContext("read_file", { path: "a.txt" })),
    ).resolves.toBeUndefined();
    await expect(
      beforeToolCall(toolContext("read_file", { path: "b.txt" })),
    ).resolves.toEqual({
      block: true,
      reason: "Tool call limit exceeded",
    });
  });
});

async function viWaitForEvent(events: RunEvent[]): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    if (events.some((event) => event.type === "permission_request")) {
      return;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  throw new Error("permission_request was not emitted");
}
