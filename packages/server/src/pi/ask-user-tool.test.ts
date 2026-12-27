import { describe, expect, it } from "vitest";
import type { RunEvent } from "@agent2026/shared";
import { AskUserBroker } from "../permissions/ask-user-broker.js";
import { createAskUserTool } from "./ask-user-tool.js";

describe("createAskUserTool", () => {
  it("emits user_question and returns the user's answer", async () => {
    const broker = new AskUserBroker();
    const events: RunEvent[] = [];
    const tool = createAskUserTool({
      broker,
      sessionId: "s1",
      runId: "r1",
      onEvent: (event) => {
        events.push(event);
        if (event.type === "user_question") {
          queueMicrotask(() => {
            broker.respond({ requestId: event.requestId, answer: "用方案 B" });
          });
        }
      },
    });

    const result = await tool.execute("call-ask", {
      question: "下一步怎么做？",
      options: ["方案 A", "方案 B"],
    });

    expect(events[0]).toMatchObject({
      type: "user_question",
      runId: "r1",
      question: "下一步怎么做？",
      options: ["方案 A", "方案 B"],
    });
    expect(result.content[0]).toMatchObject({
      type: "text",
      text: "用方案 B",
    });
  });

  it("rejects an empty question", async () => {
    const tool = createAskUserTool({
      broker: new AskUserBroker(),
      sessionId: "s1",
      runId: "r1",
      onEvent: () => undefined,
    });

    await expect(tool.execute("call-ask", { question: "  " })).rejects.toThrow(
      /question/,
    );
  });
});
