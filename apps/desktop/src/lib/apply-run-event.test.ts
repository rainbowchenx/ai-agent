import { describe, expect, it } from "vitest";
import type { MessageDto, RunEvent } from "@agent2026/shared";
import {
  applyRunEvent,
  emptyProjection,
  markRunDisconnected,
  messagesToChatItems,
  mergeRunHistory,
  appendUserMessage,
  resolveAskUserLocally,
  resolvePermissionLocally,
  rollbackOptimisticUserMessage,
  shouldApplyRunEvent,
} from "./apply-run-event.js";

describe("applyRunEvent", () => {
  it("matches out-of-order tool results by ID and preserves failures", () => {
    const items = messagesToChatItems([
      { id: "msg", role: "assistant", content: "", createdAt: "t", toolCalls: [
        { id: "a", name: "read_file", arguments: {} },
        { id: "b", name: "read_file", arguments: {} },
      ] },
      { id: "two", role: "tool", toolCallId: "b", content: "aborted", isError: true, createdAt: "t" },
      { id: "one", role: "tool", toolCallId: "a", content: "body", createdAt: "t" },
    ]);
    expect(items).toMatchObject([
      { toolCallId: "a", result: "body" },
      { toolCallId: "b", result: "aborted", isError: true },
    ]);
  });

  it("keeps a permission receipt with its tool before the final answer", () => {
    const tool = { kind: "tool", id: "c", toolCallId: "c", name: "read_file", status: "done" } as const;
    const answer = { kind: "assistant", id: "a", content: "ok", streaming: false } as const;
    const receipt = { kind: "permission", id: "p", requestId: "p", toolName: "read_file", status: "allowed" } as const;
    expect(mergeRunHistory([tool, answer], [receipt, tool, answer])).toEqual([receipt, tool, answer]);
    // The socket may close before tool_start, leaving only the permission event.
    const interrupted = { ...receipt, toolCallId: "c" };
    expect(mergeRunHistory([tool], [interrupted])).toEqual([interrupted, tool]);
  });

  it("projects streaming deltas onto one assistant bubble", () => {
    let state = emptyProjection();
    state = applyRunEvent(state, {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, { type: "message_delta", runId: "r1", delta: "hel" });
    state = applyRunEvent(state, { type: "message_delta", runId: "r1", delta: "lo" });
    state = applyRunEvent(state, {
      type: "run_end",
      runId: "r1",
      reason: "completed",
      detail: "budget_exhausted",
      taskOutcome: "partial",
    });

    expect(state.runId).toBe("r1");
    expect(state.traceId).toBe("t1");
    expect(state.status).toBe("completed");
    expect(state.taskOutcome).toBe("partial");
    expect(state.taskDetail).toBe("budget_exhausted");
    expect(state.items).toEqual([
      { kind: "assistant", id: "delta-r1-0", content: "hello", streaming: false },
    ]);
    expect(state.traceNodes).toHaveLength(3);
    expect(state.traceNodes[0]).toMatchObject({ kind: "run_start" });
    expect(state.traceNodes[state.traceNodes.length - 1]).toMatchObject({
      kind: "run_end",
      reason: "completed",
    });
  });

  it("resets traceNodes on a second run_start in the same session", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, { type: "message_delta", runId: "r1", delta: "a" });
    state = applyRunEvent(state, { type: "run_end", runId: "r1", reason: "completed" });
    expect(state.traceNodes.length).toBeGreaterThan(1);

    state = applyRunEvent(state, {
      type: "run_start",
      runId: "r2",
      sessionId: "s1",
      traceId: "t2",
    });
    expect(state.runId).toBe("r2");
    expect(state.traceNodes).toEqual([
      expect.objectContaining({ kind: "run_start" }),
    ]);
    expect(state.items.length).toBeGreaterThan(0);
  });

  it("opens and closes expandable tool cards", () => {
    let state = emptyProjection();
    state = applyRunEvent(state, {
      type: "tool_start",
      runId: "r1",
      toolCallId: "c1",
      name: "read_file",
      arguments: { path: "a.txt" },
    });
    expect(state.items[0]).toMatchObject({
      kind: "tool",
      toolCallId: "c1",
      name: "read_file",
      status: "running",
    });
    state = applyRunEvent(state, {
      type: "tool_end",
      runId: "r1",
      toolCallId: "c1",
      name: "read_file",
      result: "ok",
      durationMs: 42,
    });
    expect(state.items[0]).toMatchObject({
      status: "done",
      result: "ok",
      durationMs: 42,
    });
  });

  it("marks stop reason without dropping prior bubbles", () => {
    let state = appendUserMessage(emptyProjection(), "hi", "u1");
    state = applyRunEvent(state, { type: "message_delta", runId: "r1", delta: "ab" });
    state = applyRunEvent(state, { type: "run_end", runId: "r1", reason: "stopped" });
    expect(state.status).toBe("stopped");
    expect(state.items[0]).toEqual({ kind: "user", id: "u1", content: "hi" });
    expect(state.items[1]).toMatchObject({ content: "ab", streaming: false });
  });

  it("finalizes every streaming assistant when a user message is appended", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "message_delta",
      runId: "r1",
      delta: "first",
    });
    state = appendUserMessage(state, "steer", "u-steer");
    expect(state.items[0]).toMatchObject({
      kind: "assistant",
      content: "first",
      streaming: false,
    });
    expect(state.items[1]).toMatchObject({
      kind: "user",
      id: "u-steer",
      content: "steer",
    });
  });

  it("does not revive a finished assistant when rolling back a user bubble", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = {
      ...state,
      items: [
        {
          kind: "assistant",
          id: "a1",
          content: "need a tool",
          streaming: false,
        },
      ],
    };
    state = appendUserMessage(state, "during tool", "u-steer");
    state = rollbackOptimisticUserMessage(state, "u-steer", false);
    expect(state.items).toEqual([
      {
        kind: "assistant",
        id: "a1",
        content: "need a tool",
        streaming: false,
      },
    ]);
  });

  it("finalizes the previous assistant when a new assistant stream starts", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "message_delta",
      runId: "r1",
      delta: "first",
    });
    state = appendUserMessage(state, "steer", "u-steer");
    state = applyRunEvent(state, {
      type: "message_delta",
      runId: "r1",
      delta: "second",
    });
    expect(state.items[0]).toMatchObject({
      kind: "assistant",
      content: "first",
      streaming: false,
    });
    expect(state.items[2]).toMatchObject({
      kind: "assistant",
      content: "second",
      streaming: true,
    });
  });

  it("finalizes every streaming assistant when the run ends", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "message_delta",
      runId: "r1",
      delta: "first",
    });
    state = {
      ...state,
      items: [
        ...state.items,
        { kind: "user", id: "u-steer", content: "steer" },
        {
          kind: "assistant",
          id: "delta-r1-2",
          content: "second",
          streaming: true,
        },
      ],
    };
    state = applyRunEvent(state, {
      type: "run_end",
      runId: "r1",
      reason: "completed",
    });
    expect(
      state.items
        .filter((item) => item.kind === "assistant")
        .every((item) => item.kind === "assistant" && item.streaming === false),
    ).toBe(true);
  });

  it("keeps a live assistant streaming when an interjection is rejected", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "message_delta",
      runId: "r1",
      delta: "working",
    });
    state = appendUserMessage(state, "too late", "u-steer");
    expect(state.items.find((item) => item.kind === "assistant")).toMatchObject({
      content: "working",
      streaming: false,
    });
    state = applyRunEvent(state, {
      type: "error",
      runId: "r1",
      message: "当前没有可插话的运行",
    });
    expect(state.status).toBe("running");
    expect(
      state.traceNodes.find((node) => node.kind === "generation"),
    ).toMatchObject({ status: "running" });
    state = applyRunEvent(state, {
      type: "message_delta",
      runId: "r1",
      delta: " more",
    });
    expect(state.status).toBe("running");
    expect(
      state.items.filter((item) => item.kind === "assistant").at(-1),
    ).toMatchObject({
      streaming: true,
    });
  });

  it("collects thinking_delta onto a collapsed assistant item", () => {
    let state = emptyProjection();
    state = applyRunEvent(state, {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "thinking_delta",
      runId: "r1",
      delta: "先想",
    });
    state = applyRunEvent(state, {
      type: "message_delta",
      runId: "r1",
      delta: "答案",
    });
    expect(state.items).toEqual([
      {
        kind: "assistant",
        id: "delta-r1-0",
        content: "答案",
        thinking: "先想",
        streaming: true,
      },
    ]);
  });
});

describe("messagesToChatItems", () => {
  it("pairs stored toolCalls JSON with following tool results", () => {
    const messages: MessageDto[] = [
      { id: "m1", role: "user", content: "read it", createdAt: "t" },
      {
        id: "m2",
        role: "assistant",
        content: JSON.stringify([
          { id: "c1", name: "read_file", arguments: { path: "a.txt" } },
        ]),
        createdAt: "t",
      },
      {
        id: "m3",
        role: "tool",
        content: "file body",
        createdAt: "t",
        durationMs: 18,
      },
      { id: "m4", role: "assistant", content: "done", createdAt: "t" },
    ];
    expect(messagesToChatItems(messages)).toEqual([
      { kind: "user", id: "m1", content: "read it" },
      {
        kind: "tool",
        id: "c1",
        toolCallId: "c1",
        name: "read_file",
        arguments: { path: "a.txt" },
        result: "file body",
        status: "done",
        durationMs: 18,
      },
      { kind: "assistant", id: "m4", content: "done", streaming: false },
    ]);
  });

  it("restores thinking and images from session history", () => {
    expect(
      messagesToChatItems([
        {
          id: "u1",
          role: "user",
          content: "看图",
          createdAt: "t",
          images: [{ mimeType: "image/png", data: "abc" }],
        },
        {
          id: "a1",
          role: "assistant",
          content: "好了",
          createdAt: "t",
          thinking: "先看路径",
        },
      ]),
    ).toEqual([
      {
        kind: "user",
        id: "u1",
        content: "看图",
        images: [{ mimeType: "image/png", data: "abc" }],
      },
      {
        kind: "assistant",
        id: "a1",
        content: "好了",
        thinking: "先看路径",
        streaming: false,
      },
    ]);
  });

  it("keeps the tool name when a tool-call assistant message also has visible text", () => {
    expect(
      messagesToChatItems([
        {
          id: "a1",
          role: "assistant",
          content: "I'll try to read that file.",
          createdAt: "t",
          toolCalls: [
            {
              id: "c1",
              name: "read_file",
              arguments: { path: "../outside-secret.txt" },
            },
          ],
        },
        {
          id: "t1",
          role: "tool",
          content: "path traversal rejected",
          createdAt: "t",
        },
      ]),
    ).toEqual([
      {
        kind: "assistant",
        id: "a1",
        content: "I'll try to read that file.",
        streaming: false,
      },
      {
        kind: "tool",
        id: "c1",
        toolCallId: "c1",
        name: "read_file",
        arguments: { path: "../outside-secret.txt" },
        result: "path traversal rejected",
        status: "done",
      },
    ]);
  });

  it("keeps thinking when a tool-call assistant message has no visible text", () => {
    expect(
      messagesToChatItems([
        {
          id: "a1",
          role: "assistant",
          content: JSON.stringify([
            { id: "c1", name: "read_file", arguments: { path: "a.txt" } },
          ]),
          createdAt: "t",
          thinking: "先看路径",
        },
        { id: "t1", role: "tool", content: "file body", createdAt: "t" },
      ]),
    ).toEqual([
      {
        kind: "assistant",
        id: "a1",
        content: "",
        thinking: "先看路径",
        streaming: false,
      },
      {
        kind: "tool",
        id: "c1",
        toolCallId: "c1",
        name: "read_file",
        arguments: { path: "a.txt" },
        result: "file body",
        status: "done",
      },
    ]);
  });
});

describe("shouldApplyRunEvent", () => {
  it("drops duplicate sequence numbers except a new run_start", () => {
    let projection = emptyProjection();
    projection = applyRunEvent(projection, {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
      seq: 1,
    } as RunEvent);
    const delta = {
      type: "message_delta" as const,
      runId: "r1",
      delta: "x",
      seq: 2,
    };
    expect(shouldApplyRunEvent(projection, delta as RunEvent, "s1")).toBe(true);
    projection = applyRunEvent(projection, delta as RunEvent);
    expect(shouldApplyRunEvent(projection, delta as RunEvent, "s1")).toBe(false);
    expect(
      shouldApplyRunEvent(
        { ...projection, runId: null, lastSeq: 9, status: "running" },
        {
          type: "run_end",
          runId: "r-continue",
          reason: "error",
          seq: 1,
        } as RunEvent,
        "s1",
      ),
    ).toBe(true);
    expect(
      shouldApplyRunEvent(
        projection,
        {
          type: "run_start",
          runId: "r2",
          sessionId: "s1",
          traceId: "t2",
          seq: 1,
        } as RunEvent,
        "s1",
      ),
    ).toBe(true);
  });

  it("accepts run_start only for the selected session", () => {
    const event = {
      type: "run_start" as const,
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    };
    expect(shouldApplyRunEvent(emptyProjection(), event, "s1")).toBe(true);
    expect(shouldApplyRunEvent(emptyProjection(), event, "s2")).toBe(false);
    expect(shouldApplyRunEvent(emptyProjection(), event, null)).toBe(false);
  });

  it("ignores deltas for other runs or after run ends", () => {
    let projection = emptyProjection();
    projection = applyRunEvent(projection, {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    const delta = { type: "message_delta" as const, runId: "r1", delta: "x" };
    expect(shouldApplyRunEvent(projection, delta, "s1")).toBe(true);
    expect(
      shouldApplyRunEvent(projection, { ...delta, runId: "r2" }, "s1"),
    ).toBe(false);
    expect(shouldApplyRunEvent(projection, delta, "s2")).toBe(false);

    projection = applyRunEvent(projection, {
      type: "run_end",
      runId: "r1",
      reason: "completed",
    });
    expect(shouldApplyRunEvent(projection, delta, "s1")).toBe(false);
  });

  it("ignores events while waiting for run_start after send", () => {
    const projection = {
      ...appendUserMessage(emptyProjection(), "hi", "u1"),
      sessionId: "s1",
      status: "running" as const,
      runId: null,
      traceId: null,
    };
    expect(
      shouldApplyRunEvent(projection, {
        type: "message_delta",
        runId: "r-old",
        delta: "x",
      }, "s1"),
    ).toBe(false);
  });

  it("accepts error and run_end while waiting for run_start after send", () => {
    const projection = {
      ...appendUserMessage(emptyProjection(), "hi", "u1"),
      sessionId: "s1",
      status: "running" as const,
      runId: null,
      traceId: null,
    };
    expect(
      shouldApplyRunEvent(
        projection,
        { type: "error", runId: "r-new", message: "当前模型不支持图片输入" },
        "s1",
      ),
    ).toBe(true);
    expect(
      shouldApplyRunEvent(
        projection,
        { type: "run_end", runId: "r-new", reason: "error" },
        "s1",
      ),
    ).toBe(true);
    expect(
      shouldApplyRunEvent(
        projection,
        { type: "message_delta", runId: "r-old", delta: "x" },
        "s1",
      ),
    ).toBe(false);
  });

  it("does not let a rejected overlapping run finish the waiting first run", () => {
    const projection = {
      ...appendUserMessage(emptyProjection(), "hi", "u1"),
      sessionId: "s1",
      status: "running" as const,
      runId: null,
      traceId: null,
    };
    expect(
      shouldApplyRunEvent(
        projection,
        {
          type: "error",
          runId: "r-overlap",
          message: "当前会话已有进行中的运行",
        },
        "s1",
      ),
    ).toBe(false);
    expect(
      shouldApplyRunEvent(
        projection,
        { type: "error", runId: "r-new", message: "当前模型不支持图片输入" },
        "s1",
      ),
    ).toBe(true);
    expect(
      shouldApplyRunEvent(
        projection,
        { type: "run_end", runId: "r-new", reason: "error" },
        "s1",
      ),
    ).toBe(true);
  });

  it("ignores a foreign run_end after the live run has started", () => {
    let projection = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    expect(
      shouldApplyRunEvent(
        projection,
        { type: "run_end", runId: "r-overlap", reason: "error" },
        "s1",
      ),
    ).toBe(false);
    expect(
      shouldApplyRunEvent(
        projection,
        { type: "error", runId: "r-overlap", message: "当前会话已有进行中的运行" },
        "s1",
      ),
    ).toBe(false);
  });
});

describe("permission projection", () => {
  it("creates permission_request items with pending status", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "permission_request",
      runId: "r1",
      requestId: "req-1",
      toolName: "read_file",
      arguments: { path: "a.txt" },
    });

    expect(state.items).toEqual([
      {
        kind: "permission",
        id: "req-1",
        requestId: "req-1",
        toolName: "read_file",
        arguments: { path: "a.txt" },
        status: "pending",
      },
    ]);
  });

  it("resolves permission status locally", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "permission_request",
      runId: "r1",
      requestId: "req-1",
      toolName: "read_file",
      arguments: { path: "a.txt" },
    });

    state = resolvePermissionLocally(state, "req-1", "allowed");
    expect(state.items[0]).toMatchObject({ status: "allowed" });

    state = resolvePermissionLocally(state, "req-1", "session_allowed");
    expect(state.items[0]).toMatchObject({ status: "session_allowed" });

    state = resolvePermissionLocally(state, "req-1", "denied");
    expect(state.items[0]).toMatchObject({ status: "denied" });
  });

  it("marks pending permissions as expired on run_end", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "permission_request",
      runId: "r1",
      requestId: "req-1",
      toolName: "read_file",
      arguments: { path: "a.txt" },
    });
    state = applyRunEvent(state, {
      type: "permission_request",
      runId: "r1",
      requestId: "req-2",
      toolName: "write_file",
      arguments: { path: "b.txt" },
    });
    state = resolvePermissionLocally(state, "req-1", "allowed");
    state = applyRunEvent(state, {
      type: "run_end",
      runId: "r1",
      reason: "completed",
    });

    expect(state.items[0]).toMatchObject({ requestId: "req-1", status: "allowed" });
    expect(state.items[1]).toMatchObject({ requestId: "req-2", status: "expired" });
  });

  it("markRunDisconnected expires pending and stops a running projection", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "permission_request",
      runId: "r1",
      requestId: "req-1",
      toolName: "read_file",
      arguments: { path: "a.txt" },
    });

    state = markRunDisconnected(state);

    expect(state.status).toBe("stopped");
    expect(state.items[0]).toMatchObject({
      requestId: "req-1",
      status: "expired",
    });
  });

  it("writes usage onto the current assistant bubble", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "message_delta",
      runId: "r1",
      delta: "hello",
    });
    state = applyRunEvent(state, {
      type: "usage",
      runId: "r1",
      usage: {
        input: 5,
        output: 2,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 7,
      },
    });
    expect(state.items[0]).toMatchObject({
      kind: "assistant",
      usage: { input: 5, output: 2, totalTokens: 7 },
    });
    expect(state.runUsage).toMatchObject({ totalTokens: 7 });
  });

  it("updates running tool cards with partial output", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "tool_start",
      runId: "r1",
      toolCallId: "c1",
      name: "http_fetch",
      arguments: { url: "https://example.com" },
    });
    state = applyRunEvent(state, {
      type: "tool_progress",
      runId: "r1",
      toolCallId: "c1",
      name: "http_fetch",
      text: "partial",
    });
    expect(state.items[0]).toMatchObject({
      kind: "tool",
      progress: "partial",
      status: "running",
    });
  });

  it("inserts a live compact notice", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "context_compacted",
      runId: "r1",
      message: "已压缩较早上下文，完整记录仍可回看",
    });
    expect(state.items[0]).toMatchObject({
      kind: "compact",
      message: "已压缩较早上下文，完整记录仍可回看",
    });
  });
});

describe("ask user projection", () => {
  it("creates a pending ask_user card and stores the local answer", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "user_question",
      runId: "r1",
      requestId: "ask-1",
      question: "下一步怎么做？",
      options: ["继续", "停止"],
    });

    expect(state.items[0]).toMatchObject({
      kind: "ask_user",
      requestId: "ask-1",
      question: "下一步怎么做？",
      options: ["继续", "停止"],
      status: "pending",
    });

    state = resolveAskUserLocally(state, "ask-1", "继续");
    expect(state.items[0]).toMatchObject({
      kind: "ask_user",
      status: "answered",
      answer: "继续",
    });
  });

  it("marks pending ask_user cards as expired on run_end", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "user_question",
      runId: "r1",
      requestId: "ask-1",
      question: "还要继续吗？",
    });
    state = applyRunEvent(state, {
      type: "run_end",
      runId: "r1",
      reason: "stopped",
    });
    expect(state.items[0]).toMatchObject({
      kind: "ask_user",
      status: "expired",
    });
  });
});

describe("queue projection", () => {
  it("keeps queued items off the transcript until applied", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "queue_updated",
      runId: "r1",
      items: [{ id: "q1", kind: "follow_up", content: "later" }],
    });
    expect(state.queue).toEqual([
      { id: "q1", kind: "follow_up", content: "later" },
    ]);
    expect(state.items.some((item) => item.kind === "user")).toBe(false);
    state = applyRunEvent(state, {
      type: "queue_item_applied",
      runId: "r1",
      item: { id: "q1", kind: "follow_up", content: "later" },
    });
    expect(state.queue).toEqual([]);
    expect(state.items.at(-1)).toMatchObject({
      kind: "user",
      id: "q1",
      content: "later",
    });
  });

  it("drops a withdrawn queue item without adding a user bubble", () => {
    let state = applyRunEvent(emptyProjection(), {
      type: "run_start",
      runId: "r1",
      sessionId: "s1",
      traceId: "t1",
    });
    state = applyRunEvent(state, {
      type: "queue_updated",
      runId: "r1",
      items: [
        { id: "q1", kind: "follow_up", content: "drop me" },
        { id: "q2", kind: "follow_up", content: "keep me" },
      ],
    });
    state = applyRunEvent(state, {
      type: "queue_withdrawn",
      runId: "r1",
      itemId: "q1",
    });
    expect(state.queue.map((item) => item.content)).toEqual(["keep me"]);
    expect(state.items.some((item) => item.kind === "user")).toBe(false);
  });
});

describe("trace nodes", () => {
  it("projects run_end into TraceNode timeline", () => {
    const event: RunEvent = { type: "run_end", runId: "r", reason: "error" };
    const state = applyRunEvent(emptyProjection(), event);
    expect(state.traceNodes).toEqual([
      { id: "r:end", kind: "run_end", reason: "error" },
    ]);
  });
});
