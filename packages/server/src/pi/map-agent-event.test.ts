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

  it("maps tool_execution_end durationMs onto tool_end", () => {
    const event: AgentEvent = {
      type: "tool_execution_end",
      toolCallId: "call-1",
      toolName: "read_file",
      result: {
        content: [{ type: "text", text: "file contents" }],
        details: undefined,
      },
      isError: false,
      durationMs: 42,
    };

    expect(mapAgentEvent(event, ids)).toEqual({
      type: "tool_end",
      runId: "run-1",
      toolCallId: "call-1",
      name: "read_file",
      result: "file contents",
      isError: false,
      durationMs: 42,
    });
  });

  it("does not emit tool_start on tool_execution_start", () => {
    const event: AgentEvent = {
      type: "tool_execution_start",
      toolCallId: "call-1",
      toolName: "read_file",
      args: { path: "a.txt" },
    };

    expect(mapAgentEvent(event, ids)).toBeUndefined();
  });

  it("does not emit run_end on agent_end", () => {
    const event: AgentEvent = {
      type: "agent_end",
      messages: [],
    };

    expect(mapAgentEvent(event, ids)).toBeUndefined();
  });

  it("maps assistant message_end usage to usage", () => {
    const message = fauxAssistantMessage("ok");
    message.usage = {
      input: 10,
      output: 3,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 13,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    const event: AgentEvent = {
      type: "message_end",
      message,
    };
    expect(mapAgentEvent(event, ids)).toEqual({
      type: "usage",
      runId: "run-1",
      usage: {
        input: 10,
        output: 3,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 13,
        costTotal: 0,
      },
    });
  });

  it("maps tool_execution_update to tool_progress", () => {
    const event: AgentEvent = {
      type: "tool_execution_update",
      toolCallId: "call-1",
      toolName: "http_fetch",
      args: { url: "https://example.com" },
      partialResult: {
        content: [{ type: "text", text: "partial" }],
        details: undefined,
      },
    };
    expect(mapAgentEvent(event, ids)).toEqual({
      type: "tool_progress",
      runId: "run-1",
      toolCallId: "call-1",
      name: "http_fetch",
      text: "partial",
    });
  });

  it("maps thinking_delta to thinking_delta", () => {
    const message = fauxAssistantMessage("ok");
    const event: AgentEvent = {
      type: "message_update",
      message,
      assistantMessageEvent: {
        type: "thinking_delta",
        contentIndex: 0,
        delta: "先想",
        partial: message,
      },
    };
    expect(mapAgentEvent(event, ids)).toEqual({
      type: "thinking_delta",
      runId: "run-1",
      delta: "先想",
    });
  });
});
