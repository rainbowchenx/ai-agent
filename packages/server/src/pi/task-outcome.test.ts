import { describe, expect, it } from "vitest";
import { classifyTaskOutcome, lastAssistantHasToolCalls } from "./task-outcome.js";

describe("classifyTaskOutcome", () => {
  it("marks a natural completed run as achieved", () => {
    expect(
      classifyTaskOutcome({
        reason: "completed",
        budgetExhausted: false,
        toolResults: [],
      }),
    ).toEqual({ detail: "achieved", taskOutcome: "achieved" });
  });

  it("marks stopped and error as unverifiable", () => {
    expect(
      classifyTaskOutcome({
        reason: "stopped",
        budgetExhausted: false,
        toolResults: [],
      }),
    ).toEqual({ detail: "stopped", taskOutcome: "unverifiable" });
    expect(
      classifyTaskOutcome({
        reason: "error",
        budgetExhausted: true,
        toolResults: [{ result: "Permission denied for tool: echo", isError: true }],
      }),
    ).toEqual({ detail: "error", taskOutcome: "unverifiable" });
  });

  it("prefers budget exhaustion over later tool issues", () => {
    expect(
      classifyTaskOutcome({
        reason: "completed",
        budgetExhausted: true,
        toolResults: [{ result: "ENOENT: no such file or directory", isError: true }],
      }),
    ).toEqual({ detail: "budget_exhausted", taskOutcome: "partial" });
  });

  it("marks denied tools as needs_input", () => {
    expect(
      classifyTaskOutcome({
        reason: "completed",
        budgetExhausted: false,
        toolResults: [
          { result: "Permission denied for tool: read_file", isError: true },
        ],
      }),
    ).toEqual({ detail: "tool_denied", taskOutcome: "needs_input" });
  });

  it("marks tool limits, missing files, and other tool failures as partial", () => {
    expect(
      classifyTaskOutcome({
        reason: "completed",
        budgetExhausted: false,
        toolResults: [{ result: "Tool call limit exceeded", isError: true }],
      }),
    ).toEqual({ detail: "tool_limit", taskOutcome: "partial" });
    expect(
      classifyTaskOutcome({
        reason: "completed",
        budgetExhausted: false,
        toolResults: [
          { result: "ENOENT: no such file or directory, open 'missing.txt'", isError: true },
        ],
      }),
    ).toEqual({ detail: "missing_material", taskOutcome: "partial" });
    expect(
      classifyTaskOutcome({
        reason: "completed",
        budgetExhausted: false,
        toolResults: [{ result: "http_fetch failed", isError: true }],
      }),
    ).toEqual({ detail: "tool_failed", taskOutcome: "partial" });
  });
});

describe("lastAssistantHasToolCalls", () => {
  it("detects a trailing assistant tool call after tool results", () => {
    expect(
      lastAssistantHasToolCalls([
        {
          role: "assistant",
          content: [{ type: "toolCall", id: "c1", name: "echo", arguments: {} }],
        },
        { role: "toolResult", content: "hi" },
      ]),
    ).toBe(true);
  });

  it("treats a final text assistant as finished", () => {
    expect(
      lastAssistantHasToolCalls([
        {
          role: "assistant",
          content: [{ type: "toolCall", id: "c1", name: "echo", arguments: {} }],
        },
        { role: "toolResult", content: "hi" },
        { role: "assistant", content: [{ type: "text", text: "done" }] },
      ]),
    ).toBe(false);
  });
});
