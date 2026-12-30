import { describe, expect, it } from "vitest";
import {
  RunSocket,
  createFollowUpMessage,
  createPermissionResponse,
  createQueueWithdrawMessage,
  createRunMessage,
  createSteerMessage,
  httpToWsUrl,
  parseRunEvent,
} from "./ws-client.js";

describe("httpToWsUrl", () => {
  it("maps local http base to /ws", () => {
    expect(httpToWsUrl("http://127.0.0.1:9800")).toBe(
      "ws://127.0.0.1:9800/ws",
    );
    expect(httpToWsUrl("http://127.0.0.1:9800/")).toBe(
      "ws://127.0.0.1:9800/ws",
    );
  });
});

describe("parseRunEvent", () => {
  it("accepts shared RunEvent shapes and rejects junk", () => {
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "run_start",
          runId: "r",
          sessionId: "s",
          traceId: "t",
        }),
      ),
    ).toEqual({
      type: "run_start",
      runId: "r",
      sessionId: "s",
      traceId: "t",
    });
    expect(parseRunEvent("{")).toBeNull();
    expect(parseRunEvent(JSON.stringify({ type: "nope" }))).toBeNull();
  });

  it("parses user_question events", () => {
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "user_question",
          runId: "r",
          requestId: "ask-1",
          question: "下一步？",
          options: ["A", "B"],
        }),
      ),
    ).toEqual({
      type: "user_question",
      runId: "r",
      requestId: "ask-1",
      question: "下一步？",
      options: ["A", "B"],
    });
  });

  it("parses interjection_rejected", () => {
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "interjection_rejected",
          runId: "r",
          message: "当前没有可插话的运行",
        }),
      ),
    ).toEqual({
      type: "interjection_rejected",
      runId: "r",
      message: "当前没有可插话的运行",
    });
  });

  it("parses interjection_accepted", () => {
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "interjection_accepted",
          runId: "r",
        }),
      ),
    ).toEqual({ type: "interjection_accepted", runId: "r" });
  });

  it("parses usage, tool_progress, and context_compacted", () => {
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "usage",
          runId: "r",
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
          },
        }),
      ),
    ).toMatchObject({ type: "usage", runId: "r" });
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "tool_progress",
          runId: "r",
          toolCallId: "c1",
          name: "http_fetch",
          text: "partial",
        }),
      ),
    ).toMatchObject({ type: "tool_progress", text: "partial" });
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "context_compacted",
          runId: "r",
          message: "已压缩较早上下文，完整记录仍可回看",
        }),
      ),
    ).toMatchObject({ type: "context_compacted" });
  });

  it("parses thinking_delta", () => {
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "thinking_delta",
          runId: "r",
          delta: "想",
        }),
      ),
    ).toEqual({ type: "thinking_delta", runId: "r", delta: "想" });
  });
});

describe("createRunMessage", () => {
  it("builds the WS run request", () => {
    expect(createRunMessage("s1", "hello")).toMatchObject({
      type: "run",
      sessionId: "s1",
      content: "hello",
    });
    expect(createRunMessage("s1", "hello").requestId).toEqual(expect.any(String));
  });

  it("builds run extras plus steer and follow-up messages", () => {
    expect(
      createRunMessage("s1", "hello", {
        thinkingLevel: "low",
        images: [{ mimeType: "image/png", data: "abc" }],
      }),
    ).toMatchObject({
      type: "run",
      sessionId: "s1",
      content: "hello",
      thinkingLevel: "low",
      images: [{ mimeType: "image/png", data: "abc" }],
    });
    expect(createSteerMessage("s1", "r1", "wait", undefined)).toMatchObject({
      type: "steer",
      sessionId: "s1",
      runId: "r1",
      content: "wait",
    });
    expect(createFollowUpMessage("s1", "r1", "later")).toMatchObject({
      type: "follow_up",
      sessionId: "s1",
      runId: "r1",
      content: "later",
    });
  });
});

describe("createContinueMessage", () => {
  it("builds the WS continue request", async () => {
    const { createContinueMessage } = await import("./ws-client.js");
    expect(createContinueMessage("s1", "low")).toMatchObject({
      type: "continue",
      sessionId: "s1",
      thinkingLevel: "low",
    });
    expect(createContinueMessage("s1", "low").requestId).toEqual(
      expect.any(String),
    );
  });
});

describe("createUserAnswer", () => {
  it("builds the WS user_answer payload", async () => {
    const { createUserAnswer } = await import("./ws-client.js");
    expect(createUserAnswer("ask-1", "方案 B")).toEqual({
      type: "user_answer",
      requestId: "ask-1",
      answer: "方案 B",
    });
  });
});

describe("createPermissionResponse", () => {
  it("omits scope for once allow and for deny", () => {
    expect(createPermissionResponse("req-1", true)).toEqual({
      type: "permission_response",
      requestId: "req-1",
      allow: true,
    });
    expect(createPermissionResponse("req-1", true, "once")).toEqual({
      type: "permission_response",
      requestId: "req-1",
      allow: true,
    });
    expect(createPermissionResponse("req-1", false, "session")).toEqual({
      type: "permission_response",
      requestId: "req-1",
      allow: false,
    });
  });

  it("includes scope only for session allow", () => {
    expect(createPermissionResponse("req-2", true, "session")).toEqual({
      type: "permission_response",
      requestId: "req-2",
      allow: true,
      scope: "session",
    });
  });
});

describe("queue contract", () => {
  it("parses queue events and builds queue_withdraw", () => {
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "queue_updated",
          runId: "r",
          items: [{ id: "q1", kind: "follow_up", content: "later" }],
        }),
      ),
    ).toMatchObject({ type: "queue_updated", runId: "r" });
    expect(
      parseRunEvent(
        JSON.stringify({
          type: "queue_item_applied",
          runId: "r",
          item: { id: "q1", kind: "steer", content: "now" },
        }),
      ),
    ).toMatchObject({ type: "queue_item_applied" });
    expect(
      parseRunEvent(
        JSON.stringify({ type: "queue_withdrawn", runId: "r", itemId: "q1" }),
      ),
    ).toEqual({ type: "queue_withdrawn", runId: "r", itemId: "q1" });
    expect(createQueueWithdrawMessage("s1", "r1", "q1")).toMatchObject({
      type: "queue_withdraw",
      sessionId: "s1",
      runId: "r1",
      itemId: "q1",
    });
  });
});

describe("offline actions", () => {
  it("rejects sends and approvals instead of queuing them for the next socket", () => {
    const socket = new RunSocket(() => "http://localhost", () => {});
    expect(() => socket.sendRun("s1", "hello")).toThrow("连接尚未就绪");
    expect(() => socket.sendPermissionResponse("req1", true)).toThrow("连接尚未就绪");
  });
});
