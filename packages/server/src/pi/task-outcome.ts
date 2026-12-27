import type {
  RunEndDetail,
  RunEndReason,
  TaskOutcome,
} from "@agent2026/shared";

export type ToolResultSignal = {
  result: string;
  isError?: boolean;
};

const MISSING_MATERIAL =
  /ENOENT|no such file|cannot find|not found|找不到|系统找不到/i;

export function lastAssistantHasToolCalls(
  messages: ReadonlyArray<{ role?: string; content?: unknown }>,
): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== "assistant") {
      continue;
    }
    if (!Array.isArray(message.content)) {
      return false;
    }
    return message.content.some(
      (block) =>
        Boolean(block) &&
        typeof block === "object" &&
        (block as { type?: string }).type === "toolCall",
    );
  }
  return false;
}

export function classifyTaskOutcome(input: {
  reason: RunEndReason;
  budgetExhausted: boolean;
  toolResults: readonly ToolResultSignal[];
}): { detail: RunEndDetail; taskOutcome: TaskOutcome } {
  if (input.reason === "stopped") {
    return { detail: "stopped", taskOutcome: "unverifiable" };
  }
  if (input.reason === "error") {
    return { detail: "error", taskOutcome: "unverifiable" };
  }
  if (input.budgetExhausted) {
    return { detail: "budget_exhausted", taskOutcome: "partial" };
  }
  if (
    input.toolResults.some((item) =>
      /Permission denied for tool:/i.test(item.result),
    )
  ) {
    return { detail: "tool_denied", taskOutcome: "needs_input" };
  }
  if (
    input.toolResults.some((item) => /Tool call limit exceeded/i.test(item.result))
  ) {
    return { detail: "tool_limit", taskOutcome: "partial" };
  }
  if (
    input.toolResults.some(
      (item) => item.isError && MISSING_MATERIAL.test(item.result),
    )
  ) {
    return { detail: "missing_material", taskOutcome: "partial" };
  }
  if (input.toolResults.some((item) => item.isError)) {
    return { detail: "tool_failed", taskOutcome: "partial" };
  }
  return { detail: "achieved", taskOutcome: "achieved" };
}

export function shouldDistillRun(end: {
  reason: RunEndReason;
  taskOutcome?: TaskOutcome;
}): boolean {
  return end.reason === "completed" && end.taskOutcome === "achieved";
}
