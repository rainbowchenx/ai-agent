import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { RunEvent } from "@agent2026/shared";
import type { AskUserBroker } from "../permissions/ask-user-broker.js";

const ASK_USER_PARAMETERS = {
  type: "object",
  properties: {
    question: {
      type: "string",
      description: "Question to show the user.",
    },
    options: {
      type: "array",
      description: "Optional short choices the user can pick.",
      items: { type: "string" },
    },
  },
  required: ["question"],
} as const;

export function createAskUserTool(opts: {
  broker: AskUserBroker;
  sessionId: string;
  runId: string;
  onEvent: (event: RunEvent) => void;
  signal?: AbortSignal;
}): AgentTool {
  return {
    name: "ask_user",
    label: "Ask User",
    description:
      "Ask the user a question and wait for their answer. Use this when a decision, preference, or missing detail must come from the user.",
    parameters: ASK_USER_PARAMETERS,
    execute: async (_toolCallId, params, signal) => {
      const args = params as { question?: unknown; options?: unknown };
      const question =
        typeof args.question === "string" ? args.question.trim() : "";
      if (!question) {
        throw new Error("ask_user: question must be a non-empty string");
      }
      const options = Array.isArray(args.options)
        ? args.options
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
            .slice(0, 8)
        : [];
      const requestId = crypto.randomUUID();
      opts.onEvent({
        type: "user_question",
        runId: opts.runId,
        requestId,
        question: question.slice(0, 2000),
        ...(options.length > 0 ? { options } : {}),
      });
      const answer = await opts.broker.wait(
        {
          requestId,
          sessionId: opts.sessionId,
          runId: opts.runId,
        },
        signal ?? opts.signal,
      );
      return {
        content: [{ type: "text", text: answer }],
        details: { requestId, answer },
      };
    },
  };
}
