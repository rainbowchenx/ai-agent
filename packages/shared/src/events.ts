export type RunEvent =
  | { type: "run_start"; runId: string; sessionId: string; traceId: string }
  | { type: "message_delta"; runId: string; delta: string }
  | { type: "thinking_delta"; runId: string; delta: string }
  | { type: "usage"; runId: string; usage: import("./api.js").MessageUsage }
  | {
      type: "tool_progress";
      runId: string;
      toolCallId: string;
      name: string;
      text: string;
    }
  | { type: "context_compacted"; runId: string; message: string }
  | {
      type: "interjection_accepted";
      runId: string;
      itemId?: string;
      kind?: "steer" | "follow_up";
    }
  | { type: "interjection_rejected"; runId: string; message: string }
  | {
      type: "queue_updated";
      runId: string;
      items: import("./api.js").QueueItem[];
    }
  | {
      type: "queue_item_applied";
      runId: string;
      item: import("./api.js").QueueItem;
    }
  | { type: "queue_withdrawn"; runId: string; itemId: string }
  | {
      type: "tool_start";
      runId: string;
      toolCallId: string;
      name: string;
      arguments: unknown;
    }
  | {
      type: "tool_end";
      runId: string;
      toolCallId: string;
      name: string;
      result: string;
      isError?: boolean;
      durationMs?: number;
    }
  | {
      type: "permission_request";
      toolCallId?: string;
      runId: string;
      requestId: string;
      toolName: string;
      arguments: unknown;
    }
  | {
      type: "user_question";
      runId: string;
      requestId: string;
      question: string;
      options?: string[];
    }
  | { type: "error"; runId: string; message: string; nextStep?: string }
  | {
      type: "run_end";
      runId: string;
      reason: "completed" | "stopped" | "error";
      detail?: RunEndDetail;
      taskOutcome?: TaskOutcome;
      nextStep?: string;
    };

export type RunEndReason = Extract<RunEvent, { type: "run_end" }>["reason"];

export type RunEndDetail =
  | "achieved"
  | "budget_exhausted"
  | "tool_limit"
  | "tool_denied"
  | "tool_failed"
  | "missing_material"
  | "stopped"
  | "error";

export type TaskOutcome = "achieved" | "partial" | "needs_input" | "unverifiable";
