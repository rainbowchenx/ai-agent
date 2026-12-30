import { describe, expect, it } from "vitest";
import {
  projectPiMessageForDistill,
  projectPiMessageRow,
} from "./project-message.js";

const assistantUsage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

describe("projectPiMessageRow", () => {
  it("keeps user images and assistant thinking", () => {
    expect(
      projectPiMessageRow({
        id: "u1",
        createdAt: "2026-12-27T00:00:00.000Z",
        message: {
          role: "user",
          content: [
            { type: "text", text: "看图" },
            { type: "image", data: "abc", mimeType: "image/png" },
          ],
          timestamp: 1,
        },
      }),
    ).toMatchObject({
      role: "user",
      content: "看图",
      images: [{ mimeType: "image/png", data: "abc" }],
    });

    expect(
      projectPiMessageRow({
        id: "a1",
        createdAt: "2026-12-27T00:00:00.000Z",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "先看路径" },
            { type: "text", text: "好了" },
          ],
          api: "faux",
          provider: "openai",
          model: "gpt-4.1",
          usage: assistantUsage,
          stopReason: "stop",
          timestamp: 1,
        },
      }),
    ).toMatchObject({
      role: "assistant",
      content: "好了",
      thinking: "先看路径",
    });
  });

  it("projects assistant usage", () => {
    expect(
      projectPiMessageRow({
        id: "a-usage",
        createdAt: "2026-12-27T00:00:00.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "好了" }],
          api: "faux",
          provider: "openai",
          model: "gpt-4.1",
          usage: {
            input: 12,
            output: 4,
            cacheRead: 1,
            cacheWrite: 0,
            totalTokens: 17,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.02 },
          },
          stopReason: "stop",
          timestamp: 1,
        },
      }),
    ).toMatchObject({
      usage: {
        input: 12,
        output: 4,
        cacheRead: 1,
        cacheWrite: 0,
        totalTokens: 17,
        costTotal: 0.02,
      },
    });
  });

  it("hides redacted thinking text", () => {
    expect(
      projectPiMessageRow({
        id: "a2",
        createdAt: "2026-12-27T00:00:00.000Z",
        message: {
          role: "assistant",
          content: [
            {
              type: "thinking",
              thinking: "",
              thinkingSignature: "secret",
              redacted: true,
            },
            { type: "text", text: "可见" },
          ],
          api: "faux",
          provider: "openai",
          model: "gpt-4.1",
          usage: assistantUsage,
          stopReason: "stop",
          timestamp: 1,
        },
      }),
    ).toMatchObject({
      thinking: "思考内容已隐藏",
      content: "可见",
    });
  });

  it("keeps assistant tool calls when the same message also has visible text", () => {
    expect(
      projectPiMessageRow({
        id: "a3",
        createdAt: "2026-12-27T00:00:00.000Z",
        message: {
          role: "assistant",
          content: [
            { type: "text", text: "I'll try to read that file." },
            {
              type: "toolCall",
              id: "call_1",
              name: "read_file",
              arguments: { path: "../outside-secret.txt" },
            },
          ],
          api: "faux",
          provider: "openai",
          model: "gpt-4.1",
          usage: assistantUsage,
          stopReason: "toolUse",
          timestamp: 1,
        },
      }),
    ).toMatchObject({
      role: "assistant",
      content: "I'll try to read that file.",
      toolCalls: [
        {
          id: "call_1",
          name: "read_file",
          arguments: { path: "../outside-secret.txt" },
        },
      ],
    });
  });

  it("projects tool result duration and call identity", () => {
    expect(
      projectPiMessageRow({
        id: "t1",
        createdAt: "2026-12-27T00:00:00.000Z",
        message: {
          role: "toolResult",
          toolCallId: "call_1",
          toolName: "read_file",
          content: [{ type: "text", text: "file body" }],
          isError: false,
          timestamp: 1,
          durationMs: 18,
        },
      }),
    ).toMatchObject({
      role: "tool",
      content: "file body",
      toolCallId: "call_1",
      toolName: "read_file",
      durationMs: 18,
    });
  });

  it("preserves failed tool results for history", () => {
    expect(projectPiMessageRow({
      id: "failed", createdAt: "2026-12-27T00:00:00.000Z",
      message: { role: "toolResult", toolCallId: "c1", toolName: "read_file",
        content: [{ type: "text", text: "aborted" }], isError: true, timestamp: 1 },
    })).toMatchObject({ toolCallId: "c1", isError: true });
  });

  it("does not put thinking into distill text", () => {
    expect(
      projectPiMessageForDistill({
        role: "assistant",
        content: [
          { type: "thinking", thinking: "秘密" },
          { type: "text", text: "可见" },
        ],
        api: "faux",
        provider: "openai",
        model: "gpt-4.1",
        usage: assistantUsage,
        stopReason: "stop",
        timestamp: 1,
      }),
    ).toEqual({ role: "assistant", content: "可见" });
  });
});
