import type {
  ContinueWsRequest,
  FollowUpWsRequest,
  ImageAttachment,
  PermissionWsResponse,
  QueueWithdrawWsRequest,
  RunEvent,
  RunWsRequest,
  SteerWsRequest,
  ThinkingLevel,
  UserAnswerWsResponse,
  WsClientMessage,
} from "@agent2026/shared";

const RUN_EVENT_TYPES = new Set<RunEvent["type"]>([
  "run_start",
  "message_delta",
  "thinking_delta",
  "usage",
  "tool_progress",
  "context_compacted",
  "interjection_accepted",
  "interjection_rejected",
  "queue_updated",
  "queue_item_applied",
  "queue_withdrawn",
  "tool_start",
  "tool_end",
  "permission_request",
  "user_question",
  "error",
  "run_end",
]);

export function httpToWsUrl(baseUrl: string, token?: string): string {
  const normalized = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const url = new URL("ws", normalized);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  if (token) {
    url.searchParams.set("token", token);
  }
  return url.toString();
}

export function createRunMessage(
  sessionId: string,
  content: string,
  extras?: {
    images?: ImageAttachment[];
    thinkingLevel?: ThinkingLevel;
  },
): RunWsRequest {
  return {
    type: "run",
    sessionId,
    content,
    ...(extras?.images && extras.images.length > 0
      ? { images: extras.images }
      : {}),
    ...(extras?.thinkingLevel ? { thinkingLevel: extras.thinkingLevel } : {}),
    requestId: crypto.randomUUID(),
  };
}

export function createSteerMessage(
  sessionId: string,
  runId: string,
  content: string,
  images?: ImageAttachment[],
): SteerWsRequest {
  return {
    type: "steer",
    sessionId,
    runId,
    content,
    ...(images && images.length > 0 ? { images } : {}),
    requestId: crypto.randomUUID(),
  };
}

export function createContinueMessage(
  sessionId: string,
  thinkingLevel?: ThinkingLevel,
): ContinueWsRequest {
  return {
    type: "continue",
    sessionId,
    requestId: crypto.randomUUID(),
    ...(thinkingLevel ? { thinkingLevel } : {}),
  };
}

export function createQueueWithdrawMessage(
  sessionId: string,
  runId: string,
  itemId: string,
): QueueWithdrawWsRequest {
  return {
    type: "queue_withdraw",
    sessionId,
    runId,
    itemId,
    requestId: crypto.randomUUID(),
  };
}

export function createFollowUpMessage(
  sessionId: string,
  runId: string,
  content: string,
  images?: ImageAttachment[],
): FollowUpWsRequest {
  return {
    type: "follow_up",
    sessionId,
    runId,
    content,
    ...(images && images.length > 0 ? { images } : {}),
    requestId: crypto.randomUUID(),
  };
}

export function createPermissionResponse(
  requestId: string,
  allow: boolean,
  scope?: "once" | "session",
): PermissionWsResponse {
  return {
    type: "permission_response",
    requestId,
    allow,
    ...(allow && scope === "session" ? { scope: "session" } : {}),
  };
}

export function createUserAnswer(
  requestId: string,
  answer: string,
): UserAnswerWsResponse {
  return {
    type: "user_answer",
    requestId,
    answer,
  };
}

export function parseRunEvent(raw: string): RunEvent | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const type = (parsed as { type?: unknown }).type;
    if (typeof type !== "string" || !RUN_EVENT_TYPES.has(type as RunEvent["type"])) {
      return null;
    }
    return parsed as RunEvent;
  } catch {
    return null;
  }
}

export class RunSocket {
  private ws: WebSocket | null = null;
  private queue: string[] = [];
  private closed = true;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private openedOnce = false;

  constructor(
    private readonly getBaseUrl: () => string,
    private readonly onEvent: (event: RunEvent) => void,
    private readonly onDisconnect?: () => void,
    private readonly getToken?: () => string,
    private readonly onReconnect?: () => void,
  ) {}

  connect(): void {
    this.closed = false;
    this.open();
  }

  sendRun(
    sessionId: string,
    content: string,
    extras?: { images?: ImageAttachment[]; thinkingLevel?: ThinkingLevel },
  ): void {
    this.sendJson(createRunMessage(sessionId, content, extras));
  }

  sendSteer(
    sessionId: string,
    runId: string,
    content: string,
    images?: ImageAttachment[],
  ): void {
    this.sendJson(createSteerMessage(sessionId, runId, content, images));
  }

  sendContinue(sessionId: string, thinkingLevel?: ThinkingLevel): void {
    this.sendJson(createContinueMessage(sessionId, thinkingLevel));
  }

  sendFollowUp(
    sessionId: string,
    runId: string,
    content: string,
    images?: ImageAttachment[],
  ): void {
    this.sendJson(createFollowUpMessage(sessionId, runId, content, images));
  }

  sendQueueWithdraw(sessionId: string, runId: string, itemId: string): void {
    this.sendJson(createQueueWithdrawMessage(sessionId, runId, itemId));
  }

  sendPermissionResponse(
    requestId: string,
    allow: boolean,
    scope?: "once" | "session",
  ): void {
    this.sendJson(createPermissionResponse(requestId, allow, scope));
  }

  sendUserAnswer(requestId: string, answer: string): void {
    this.sendJson(createUserAnswer(requestId, answer));
  }

  sendJson(message: WsClientMessage): void {
    const payload = JSON.stringify(message);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(payload);
      return;
    }
    this.queue.push(payload);
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.open();
    }
  }

  close(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
    this.queue = [];
  }

  private open(): void {
    if (this.closed) {
      return;
    }
    const url = httpToWsUrl(this.getBaseUrl(), this.getToken?.());
    const socket = new WebSocket(url);
    this.ws = socket;
    socket.onopen = () => {
      if (this.ws !== socket) {
        return;
      }
      for (const payload of this.queue) {
        socket.send(payload);
      }
      this.queue = [];
      if (this.openedOnce) {
        this.onReconnect?.();
      }
      this.openedOnce = true;
    };
    socket.onmessage = (event) => {
      const parsed = parseRunEvent(String(event.data));
      if (parsed) {
        this.onEvent(parsed);
      }
    };
    socket.onclose = () => {
      if (this.ws !== socket || this.closed) {
        return;
      }
      this.onDisconnect?.();
      this.reconnectTimer = setTimeout(() => this.open(), 500);
    };
  }
}
