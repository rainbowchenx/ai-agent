import type {
  ImageAttachment,
  MessageDto,
  MessageUsage,
  QueueItem,
  RunEndDetail,
  RunEvent,
  TaskOutcome,
} from "@agent2026/shared";
import { applyTraceEvent, type TraceNode } from "./trace-nodes.js";

export type ChatItem =
  | { kind: "user"; id: string; content: string; images?: ImageAttachment[] }
  | {
      kind: "assistant";
      id: string;
      content: string;
      thinking?: string;
      streaming: boolean;
      usage?: MessageUsage;
    }
  | {
      kind: "tool";
      id: string;
      toolCallId: string;
      name: string;
      arguments?: unknown;
      result?: string;
      progress?: string;
      isError?: boolean;
      status: "running" | "done";
      durationMs?: number;
    }
  | { kind: "error"; id: string; message: string; nextStep?: string }
  | { kind: "compact"; id: string; message: string }
  | {
      kind: "permission";
      toolCallId?: string;
      id: string;
      requestId: string;
      toolName: string;
      arguments?: unknown;
      status: "pending" | "allowed" | "session_allowed" | "denied" | "expired";
    }
  | {
      kind: "ask_user";
      id: string;
      requestId: string;
      question: string;
      options?: string[];
      answer?: string;
      status: "pending" | "answered" | "expired";
    };

export type PermissionResolveStatus = "allowed" | "session_allowed" | "denied";

export type RunStatus = "idle" | "running" | "completed" | "stopped" | "error";

export type RunProjection = {
  items: ChatItem[];
  queue: QueueItem[];
  runId: string | null;
  sessionId: string | null;
  traceId: string | null;
  status: RunStatus;
  traceNodes: TraceNode[];
  runUsage?: MessageUsage;
  taskOutcome?: TaskOutcome;
  taskDetail?: RunEndDetail;
  lastSeq?: number;
  startedAt?: number;
};

export function emptyProjection(): RunProjection {
  return {
    items: [],
    queue: [],
    runId: null,
    sessionId: null,
    traceId: null,
    status: "idle",
    traceNodes: [],
  };
}

export function isPendingQueueId(id: string): boolean {
  return id.startsWith("pending:");
}

function addUsage(current: MessageUsage | undefined, next: MessageUsage): MessageUsage {
  return {
    input: (current?.input ?? 0) + next.input,
    output: (current?.output ?? 0) + next.output,
    cacheRead: (current?.cacheRead ?? 0) + next.cacheRead,
    cacheWrite: (current?.cacheWrite ?? 0) + next.cacheWrite,
    totalTokens: (current?.totalTokens ?? 0) + next.totalTokens,
    ...((current?.costTotal ?? 0) + (next.costTotal ?? 0) > 0 ||
    current?.costTotal !== undefined ||
    next.costTotal !== undefined
      ? { costTotal: (current?.costTotal ?? 0) + (next.costTotal ?? 0) }
      : {}),
  };
}

export function shouldApplyRunEvent(
  projection: RunProjection,
  event: RunEvent,
  selectedSessionId: string | null,
): boolean {
  const seq = (event as RunEvent & { seq?: number }).seq;
  if (
    event.type !== "run_start" &&
    projection.runId !== null &&
    event.runId === projection.runId &&
    typeof seq === "number" &&
    projection.lastSeq !== undefined &&
    seq <= projection.lastSeq
  ) {
    return false;
  }
  if (!selectedSessionId) {
    return false;
  }
  if (event.type === "run_start") {
    return event.sessionId === selectedSessionId;
  }
  if (projection.status !== "running") {
    return false;
  }
  if (projection.sessionId !== selectedSessionId) {
    return false;
  }
  if (projection.runId === null && event.type === "error") {
    return !/已有进行中的运行/.test(event.message);
  }
  if (projection.runId === null && event.type === "run_end") {
    return true;
  }
  return projection.runId !== null && event.runId === projection.runId;
}

export function applyRunEvent(
  state: RunProjection,
  event: RunEvent,
): RunProjection {
  const seq = (event as RunEvent & { seq?: number }).seq;
  const next: RunProjection = {
    ...state,
    items: state.items.slice(),
    traceNodes:
      event.type === "run_start"
        ? applyTraceEvent([], event)
        : applyTraceEvent(state.traceNodes, event),
    ...(typeof seq === "number" ? { lastSeq: seq } : {}),
  };

  switch (event.type) {
    case "run_start":
      next.runId = event.runId;
      next.sessionId = event.sessionId;
      next.traceId = event.traceId;
      next.status = "running";
      next.queue = [];
      next.runUsage = undefined;
      next.taskOutcome = undefined;
      next.taskDetail = undefined;
      next.startedAt = Date.now();
      return next;
    case "usage": {
      next.runUsage = addUsage(next.runUsage, event.usage);
      for (let i = next.items.length - 1; i >= 0; i -= 1) {
        const item = next.items[i];
        if (item?.kind === "assistant") {
          next.items[i] = { ...item, usage: event.usage };
          break;
        }
      }
      return next;
    }
    case "tool_progress": {
      const index = next.items.findIndex(
        (item) => item.kind === "tool" && item.toolCallId === event.toolCallId,
      );
      if (index >= 0 && next.items[index]?.kind === "tool") {
        next.items[index] = {
          ...next.items[index],
          progress: event.text,
        };
      }
      return next;
    }
    case "context_compacted":
      next.items.push({
        kind: "compact",
        id: `compact-${event.runId}-${next.items.length}`,
        message: event.message,
      });
      return next;
    case "interjection_accepted":
    case "interjection_rejected":
      return next;
    case "queue_updated": {
      const pending = next.queue.filter(
        (item) =>
          isPendingQueueId(item.id) &&
          !event.items.some((confirmed) => confirmed.id === item.id),
      );
      next.queue = [...event.items, ...pending];
      return next;
    }
    case "queue_item_applied":
      next.queue = next.queue.filter((item) => item.id !== event.item.id);
      next.items.push({
        kind: "user",
        id: event.item.id,
        content: event.item.content,
        ...(event.item.images ? { images: event.item.images } : {}),
      });
      return next;
    case "queue_withdrawn":
      next.queue = next.queue.filter((item) => item.id !== event.itemId);
      return next;
    case "thinking_delta": {
      const streamingIndex = findStreamingAssistantIndex(next.items);
      const current =
        streamingIndex >= 0 ? next.items[streamingIndex] : undefined;
      if (current?.kind === "assistant" && current.streaming) {
        next.items[streamingIndex] = {
          ...current,
          thinking: `${current.thinking ?? ""}${event.delta}`,
        };
      } else {
        finalizeStreaming(next.items);
        next.items.push({
          kind: "assistant",
          id: `delta-${event.runId}-${next.items.length}`,
          content: "",
          thinking: event.delta,
          streaming: true,
        });
      }
      return next;
    }
    case "message_delta": {
      const streamingIndex = findStreamingAssistantIndex(next.items);
      const current =
        streamingIndex >= 0 ? next.items[streamingIndex] : undefined;
      if (current?.kind === "assistant" && current.streaming) {
        next.items[streamingIndex] = {
          ...current,
          content: current.content + event.delta,
        };
      } else {
        finalizeStreaming(next.items);
        next.items.push({
          kind: "assistant",
          id: `delta-${event.runId}-${next.items.length}`,
          content: event.delta,
          streaming: true,
        });
      }
      return next;
    }
    case "tool_start":
      finalizeStreaming(next.items);
      next.items.push({
        kind: "tool",
        id: event.toolCallId,
        toolCallId: event.toolCallId,
        name: event.name,
        arguments: event.arguments,
        status: "running",
      });
      return next;
    case "tool_end": {
      const index = next.items.findIndex(
        (item) => item.kind === "tool" && item.toolCallId === event.toolCallId,
      );
      if (index >= 0 && next.items[index]?.kind === "tool") {
        const current = next.items[index];
        next.items[index] = {
          ...current,
          name: event.name || current.name,
          result: event.result,
          isError: event.isError,
          status: "done",
          ...(typeof event.durationMs === "number"
            ? { durationMs: event.durationMs }
            : {}),
        };
      } else {
        next.items.push({
          kind: "tool",
          id: event.toolCallId,
          toolCallId: event.toolCallId,
          name: event.name,
          result: event.result,
          isError: event.isError,
          status: "done",
          ...(typeof event.durationMs === "number"
            ? { durationMs: event.durationMs }
            : {}),
        });
      }
      return next;
    }
    case "permission_request":
      next.items.push({
        kind: "permission",
        id: event.requestId,
        ...(event.toolCallId ? { toolCallId: event.toolCallId } : {}),
        requestId: event.requestId,
        toolName: event.toolName,
        arguments: event.arguments,
        status: "pending",
      });
      return next;
    case "user_question":
      next.items.push({
        kind: "ask_user",
        id: event.requestId,
        requestId: event.requestId,
        question: event.question,
        ...(event.options && event.options.length > 0
          ? { options: event.options }
          : {}),
        status: "pending",
      });
      return next;
    case "error": {
      const liveTurn = next.status === "running" && next.runId !== null;
      if (!liveTurn) {
        finalizeStreaming(next.items);
      }
      next.items.push({
        kind: "error",
        id: `err-${event.runId}-${next.items.length}`,
        message: event.message,
        nextStep: event.nextStep,
      });
      return next;
    }
    case "run_end":
      finalizeStreaming(next.items);
      next.status = event.reason;
      next.queue = [];
      next.taskOutcome = event.taskOutcome;
      next.taskDetail = event.detail;
      if (!next.runId) {
        next.runId = event.runId;
      }
      expirePendingPermissions(next.items);
      expirePendingAskUser(next.items);
      return next;
  }
}

export function resolveAskUserLocally(
  state: RunProjection,
  requestId: string,
  answer: string,
): RunProjection {
  return {
    ...state,
    items: state.items.map((item) =>
      item.kind === "ask_user" && item.requestId === requestId
        ? { ...item, status: "answered", answer }
        : item,
    ),
  };
}

export function resolvePermissionLocally(
  state: RunProjection,
  requestId: string,
  status: PermissionResolveStatus,
): RunProjection {
  return {
    ...state,
    items: state.items.map((item) =>
      item.kind === "permission" && item.requestId === requestId
        ? { ...item, status }
        : item,
    ),
  };
}

/** Expire pending permission cards; if run still "running", mark stopped (WS drop). */
export function markRunDisconnected(state: RunProjection): RunProjection {
  const items = state.items.slice();
  expirePendingPermissions(items);
  expirePendingAskUser(items);
  finalizeStreaming(items);
  if (state.status !== "running") {
    return { ...state, items, queue: [] };
  }
  return { ...state, items, queue: [], status: "stopped" };
}

export function appendQueueItem(
  state: RunProjection,
  item: QueueItem,
): RunProjection {
  const items = state.items.slice();
  finalizeStreaming(items);
  return {
    ...state,
    items,
    queue: [...state.queue, item],
  };
}

export function confirmQueueItem(
  state: RunProjection,
  localId: string,
  itemId: string,
  kind: QueueItem["kind"],
): RunProjection {
  return {
    ...state,
    queue: state.queue.map((item) =>
      item.id === localId ? { ...item, id: itemId, kind } : item,
    ),
  };
}

export function rollbackOptimisticQueueItem(
  state: RunProjection,
  id: string,
  restoreStreaming = false,
): RunProjection {
  const items = state.items.slice();
  if (state.status === "running" && restoreStreaming) {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (item?.kind === "assistant") {
        items[i] = { ...item, streaming: true };
        break;
      }
    }
  }
  return {
    ...state,
    items,
    queue: state.queue.filter((item) => item.id !== id),
  };
}

export function appendUserMessage(
  state: RunProjection,
  content: string,
  id: string = crypto.randomUUID(),
  images?: ImageAttachment[],
): RunProjection {
  const items = state.items.slice();
  finalizeStreaming(items);
  items.push({
    kind: "user",
    id,
    content,
    ...(images && images.length > 0 ? { images } : {}),
  });
  return {
    ...state,
    items,
  };
}

export function rollbackOptimisticUserMessage(
  state: RunProjection,
  id: string,
  restoreStreaming = false,
): RunProjection {
  const items = state.items.filter((item) => item.id !== id);
  if (state.status === "running" && restoreStreaming) {
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i];
      if (item?.kind === "assistant") {
        items[i] = { ...item, streaming: true };
        break;
      }
    }
  }
  return { ...state, items };
}

export function messagesToChatItems(messages: MessageDto[]): ChatItem[] {
  const items: ChatItem[] = [];
  const pending = new Map<string, number>();

  for (const message of messages) {
    if (message.role === "user") {
      pending.clear();
      items.push({
        kind: "user",
        id: message.id,
        content: message.content,
        ...(message.images ? { images: message.images } : {}),
      });
      continue;
    }
    if (message.role === "assistant") {
      const calls =
        message.toolCalls && message.toolCalls.length > 0
          ? message.toolCalls
          : parseToolCalls(message.content);
      if (calls) {
        const visibleText = parseToolCalls(message.content)
          ? ""
          : message.content;
        if (message.thinking || visibleText || message.usage) {
          items.push({
            kind: "assistant",
            id: message.id,
            content: visibleText,
            streaming: false,
            ...(message.thinking ? { thinking: message.thinking } : {}),
            ...(message.usage ? { usage: message.usage } : {}),
          });
        }
        for (const call of calls) {
          const toolCallId = call.id || message.id;
          items.push({
            kind: "tool",
            id: toolCallId,
            toolCallId,
            name: call.name || "tool",
            arguments: call.arguments,
            status: "done",
          });
          pending.set(toolCallId, items.length - 1);
        }
        continue;
      }
      items.push({
        kind: "assistant",
        id: message.id,
        content: message.content,
        streaming: false,
        ...(message.thinking ? { thinking: message.thinking } : {}),
        ...(message.usage ? { usage: message.usage } : {}),
      });
      continue;
    }
    if (message.role === "tool") {
      // Only legacy results without call IDs can be paired by arrival order.
      const pendingId = message.toolCallId || pending.keys().next().value;
      const index = pendingId ? pending.get(pendingId) ?? -1 : -1;
      if (pendingId) pending.delete(pendingId);
      if (index >= 0 && items[index]?.kind === "tool") {
        items[index] = {
          ...items[index],
          ...(message.isError ? { isError: true } : {}),
          result: message.content,
          status: "done",
          ...(typeof message.durationMs === "number"
            ? { durationMs: message.durationMs }
            : {}),
        };
      } else {
        items.push({
          kind: "tool",
          id: message.id,
          toolCallId: message.toolCallId || message.id,
          name: message.toolName || "tool",
          ...(message.isError ? { isError: true } : {}),
          result: message.content,
          status: "done",
          ...(typeof message.durationMs === "number"
            ? { durationMs: message.durationMs }
            : {}),
        });
      }
    }
  }

  return items;
}

// Permissions and questions are transient. Keep them next to the tool they
// preceded when the persisted history replaces the streaming projection.
export function mergeRunHistory(history: ChatItem[], live: ChatItem[]): ChatItem[] {
  const anchors = new Map<string, number>();
  history.forEach((item, i) => {
    if (item.kind === "tool") anchors.set(item.toolCallId, i);
  });
  const before = new Map<number, ChatItem[]>();
  let next = history.length;
  for (let i = live.length - 1; i >= 0; i--) {
    const item = live[i];
    if (item.kind === "tool") {
      next = anchors.get(item.toolCallId) ?? next;
    } else if (item.kind === "user") {
      // New live user IDs differ from their persisted IDs.
      for (let j = next - 1; j >= 0; j--) {
        if (history[j].kind === "user") { next = j; break; }
      }
    } else if (item.kind !== "assistant") {
      const position = item.kind === "permission" && item.toolCallId
        ? anchors.get(item.toolCallId) ?? next : next;
      const group = before.get(position) ?? [];
      group.push(item);
      before.set(position, group);
    }
  }
  const result: ChatItem[] = [];
  for (let i = 0; i <= history.length; i++) {
    const group = before.get(i);
    if (group) result.push(...group.reverse());
    if (i < history.length) result.push(history[i]);
  }
  return result;
}

export function projectionFromMessages(
  sessionId: string,
  messages: MessageDto[],
): RunProjection {
  return {
    ...emptyProjection(),
    sessionId,
    items: messagesToChatItems(messages),
  };
}

type StoredToolCall = {
  id?: string;
  name?: string;
  arguments?: unknown;
};

function parseToolCalls(content: string): StoredToolCall[] | null {
  const trimmed = content.trim();
  if (!trimmed.startsWith("[")) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return null;
    }
    if (
      !parsed.every(
        (item) =>
          item &&
          typeof item === "object" &&
          ("name" in item || "id" in item),
      )
    ) {
      return null;
    }
    return parsed as StoredToolCall[];
  } catch {
    return null;
  }
}

function findStreamingAssistantIndex(items: ChatItem[]): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item?.kind === "assistant" && item.streaming) {
      return i;
    }
  }
  return -1;
}

function finalizeStreaming(items: ChatItem[]): void {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item?.kind === "assistant" && item.streaming) {
      items[i] = { ...item, streaming: false };
    }
  }
}

function expirePendingPermissions(items: ChatItem[]): void {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item?.kind === "permission" && item.status === "pending") {
      items[i] = { ...item, status: "expired" };
    }
  }
}

function expirePendingAskUser(items: ChatItem[]): void {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item?.kind === "ask_user" && item.status === "pending") {
      items[i] = { ...item, status: "expired" };
    }
  }
}
