import type { AgentEvent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { mapAgentEvent } from "./map-agent-event.js";

const ids = { runId: "run-1" };

describe("mapAgentEvent", () => {
  it("maps message_update text_delta to message_delta", () => {
    const message = fauxAssistantMessage("ok");
    const event: AgentEvent = {
      type: "message_update",
      message,
      assistantMessageEvent: {
        type: "text_delta",
        contentIndex: 0,
        delta: "ok",
        partial: message,
      },
    };

    expect(mapAgentEvent(event, ids)).toEqual({
      type: "message_delta",
      runId: "run-1",
      delta: "ok",
    });
  });

  it("maps tool_execution_end to tool_end with text extracted from content", () => {
    const event: AgentEvent = {
      type: "tool_execution_end",
      toolCallId: "call-1",
      toolName: "read_file",
      result: {
        content: [{ type: "text", text: "file contents" }],
        details: undefined,
      },
      isError: false,
    };

    expect(mapAgentEvent(event, ids)).toEqual({
      type: "tool_end",
      runId: "run-1",
      toolCallId: "call-1",
      name: "read_file",
      result: "file contents",
      isError: false,
    });
  });

  it("maps tool_execution_start to tool_start", () => {
    const event: AgentEvent = {
      type: "tool_execution_start",
      toolCallId: "call-1",
      toolName: "read_file",
      args: { path: "a.txt" },
    };

    expect(mapAgentEvent(event, ids)).toEqual({
      type: "tool_start",
      runId: "run-1",
      toolCallId: "call-1",
      name: "read_file",
      arguments: { path: "a.txt" },
    });
  });

  it("does not emit run_end on agent_end", () => {
    const event: AgentEvent = {
      type: "agent_end",
      messages: [],
    };

    expect(mapAgentEvent(event, ids)).toBeUndefined();
  });
});
