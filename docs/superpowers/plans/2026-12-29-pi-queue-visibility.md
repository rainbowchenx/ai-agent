# Pi Queue Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让工作台在运行中看到尚未生效的插话和结束后发送，并能逐条撤回，同时保持 HTTP/WS 架构和现有停止后保留未消费消息的行为。

**Architecture:** 桌面继续只连 Server。共享契约扩展 `RunEvent` 与 WS 消息。Server 为每个活 run 维护排队清单；入队后发 `queue_updated`；内核取出时发 `queue_item_applied`；撤回时按剩余项重建对应 Pi 队列并删除尚未取走的 JSONL 记录。桌面用排队条展示清单，取走后才把消息画进对话。

**Tech Stack:** TypeScript、Vitest、Fastify WebSocket、`@earendil-works/pi-agent-core@1.11.0`、React 19、Playwright Electron。

## Global Constraints

- 桌面 Renderer 不得 import Pi；只走现有 HTTP/WS。
- 不改 `steeringMode` / `followUpMode`，继续 Pi 默认 `one-at-a-time`。
- 工具执行继续 `sequential`。
- 不启用 `bash` / `edit` / `write`。
- 不把 Pi 原始事件透传给桌面。
- 停止后尚未消费的排队用户消息继续留在会话历史。
- 现有 `data-composer`、`data-composer-input`、`data-composer-send`、`data-composer-follow-up`、`data-stop-run`、`data-interjection-status`、`data-message`、`data-message-kind`、`data-chat-pane` 不得改名或删除。
- 新增选择器固定为 `data-queue-strip`、`data-queue-item`、`data-queue-withdraw`。`data-queue-item` 同时带 `data-queue-kind="steer" | "follow_up"` 和 `data-queue-id`。
- 测试使用 faux provider，不打真实网，不依赖真实 API Key。
- 用户未要求时不要 `git commit`。
- PowerShell 命令用 `;` 分隔，不用 `&&`。
- 不改窗口材质、玻璃视觉、MCP 工具命名、记忆写入白名单、思考、图片校验、压缩、继续、会话管理和模型切换。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `packages/shared/src/events.ts` | 扩展 `interjection_accepted`；新增 `queue_updated` / `queue_item_applied` / `queue_withdrawn` |
| `packages/shared/src/api.ts` | `QueueItem`、`QueueWithdrawWsRequest`、扩展 `WsClientMessage` |
| `packages/shared/src/index.ts` | 导出 `QueueItem`、`QueueWithdrawWsRequest` |
| `packages/server/src/pi/run-queue.ts` | 排队清单、drain 包装、按剩余项重建队列 |
| `packages/server/src/pi/run-queue.test.ts` | 清单入队、取出、撤回、重建顺序 |
| `packages/server/src/pi/run-session.ts` | 把活 Agent 交给队列观察；取出时回调 |
| `packages/server/src/ws/run-hub.ts` | `LiveRun` 保存清单 |
| `packages/server/src/routes/runs.ts` | 入队写清单、处理 `queue_withdraw`、发出新事件 |
| `packages/server/src/routes/runs.test.ts` | WS 清单、取出、逐条撤回、停止保留未消费消息 |
| `apps/desktop/src/lib/ws-client.ts` | 发送 `queue_withdraw`；解析新事件 |
| `apps/desktop/src/lib/ws-client.test.ts` | 客户端消息与事件解析 |
| `apps/desktop/src/lib/apply-run-event.ts` | 投影排队条；取走后插入用户消息 |
| `apps/desktop/src/lib/apply-run-event.test.ts` | 排队投影单测 |
| `apps/desktop/src/stores/session-store.ts` | 插话/续发进入排队条，不再立刻插入对话 |
| `apps/desktop/src/stores/session-store.test.ts` | 更新现有插话乐观更新断言 |
| `apps/desktop/src/components/chat/queue-strip.tsx` | 排队条 UI |
| `apps/desktop/src/components/chat/queue-strip.test.ts` | 选择器与文案 markup |
| `apps/desktop/src/components/chat/composer.tsx` | 输入框上方挂排队条 |
| `apps/desktop/src/styles.css` | 排队条样式，沿用现有玻璃 token |
| `apps/desktop/e2e/workbench.smoke.spec.ts` | 结束后发送出现排队条；撤回后消失 |

---

### Task 1: Shared queue contract

**Files:**
- Modify: `packages/shared/src/events.ts`
- Modify: `packages/shared/src/api.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `apps/desktop/src/lib/ws-client.ts`
- Modify: `apps/desktop/src/lib/ws-client.test.ts`

**Interfaces:**
- Produces:
  - `QueueItem = { id: string; kind: "steer" | "follow_up"; content: string; images?: ImageAttachment[] }`
  - `QueueWithdrawWsRequest = { type: "queue_withdraw"; sessionId: string; runId: string; itemId: string; requestId?: string }`
  - `RunEvent` 新增 `queue_updated` / `queue_item_applied` / `queue_withdrawn`
  - `interjection_accepted` 增加可选 `itemId` 与 `kind`

- [ ] **Step 1: Write the failing desktop parser test**

在 `apps/desktop/src/lib/ws-client.test.ts` 增加：

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop test src/lib/ws-client.test.ts`
Expected: FAIL，`createQueueWithdrawMessage` 未定义，且新事件被 `parseRunEvent` 丢弃。

- [ ] **Step 3: Write the shared types and client helpers**

`packages/shared/src/api.ts` 增加：

```ts
export type QueueItem = {
  id: string;
  kind: "steer" | "follow_up";
  content: string;
  images?: ImageAttachment[];
};

export type QueueWithdrawWsRequest = {
  type: "queue_withdraw";
  sessionId: string;
  runId: string;
  itemId: string;
  requestId?: string;
};
```

把 `QueueWithdrawWsRequest` 加入 `WsClientMessage`。

`packages/shared/src/events.ts`：

```ts
| {
    type: "interjection_accepted";
    runId: string;
    itemId?: string;
    kind?: "steer" | "follow_up";
  }
| { type: "queue_updated"; runId: string; items: import("./api.js").QueueItem[] }
| {
    type: "queue_item_applied";
    runId: string;
    item: import("./api.js").QueueItem;
  }
| { type: "queue_withdrawn"; runId: string; itemId: string }
```

`packages/shared/src/index.ts` 导出 `QueueItem` 与 `QueueWithdrawWsRequest`。

`apps/desktop/src/lib/ws-client.ts`：把三个新 type 加入 `RUN_EVENT_TYPES`，并增加：

```ts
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
```

`RunSocket` 增加 `sendQueueWithdraw(sessionId, runId, itemId)`。

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/desktop test src/lib/ws-client.test.ts`
Expected: PASS

---

### Task 2: Server queue ledger

**Files:**
- Create: `packages/server/src/pi/run-queue.ts`
- Create: `packages/server/src/pi/run-queue.test.ts`
- Modify: `packages/server/src/pi/run-session.ts`
- Modify: `packages/server/src/ws/run-hub.ts`

**Interfaces:**
- Consumes: `QueueItem`、Pi `Agent.steer` / `followUp` / `clearSteeringQueue` / `clearFollowUpQueue`
- Produces:
  - `createRunQueue(): RunQueue`
  - `RunQueue.enqueue({ kind, message, messageLineId, content, images }): QueueItem`
  - `RunQueue.pendingItems(): QueueItem[]`
  - `RunQueue.markApplied(message: AgentMessage): QueueItem | undefined`
  - `RunQueue.withdraw(itemId: string): PendingQueueEntry | undefined`
  - `RunQueue.pendingMessages(kind: "steer" | "follow_up"): AgentMessage[]`
  - `RunQueue.onApplied(listener: (item: QueueItem) => void): void`
  - `observeAgentQueues(agent: Agent, queue: RunQueue): void`
  - `rebuildAgentQueue(agent: Agent, kind: "steer" | "follow_up", messages: AgentMessage[]): void`

- [ ] **Step 1: Write the failing ledger test**

```ts
import { describe, expect, it } from "vitest";
import { Agent } from "@earendil-works/pi-agent-core";
import { createRunQueue, observeAgentQueues, rebuildAgentQueue } from "./run-queue.js";

function user(content: string) {
  return { role: "user" as const, content, timestamp: Date.now() };
}

describe("run queue ledger", () => {
  it("lists steer items before follow-up items", () => {
    const queue = createRunQueue();
    const follow = queue.enqueue({
      kind: "follow_up",
      message: user("later"),
      messageLineId: "m2",
      content: "later",
    });
    const steer = queue.enqueue({
      kind: "steer",
      message: user("now"),
      messageLineId: "m1",
      content: "now",
    });
    expect(queue.pendingItems().map((item) => item.id)).toEqual([
      steer.id,
      follow.id,
    ]);
  });

  it("marks the matching user message applied and drops it from pending", () => {
    const queue = createRunQueue();
    const message = user("now");
    const item = queue.enqueue({
      kind: "steer",
      message,
      messageLineId: "m1",
      content: "now",
    });
    expect(queue.markApplied(message)?.id).toBe(item.id);
    expect(queue.pendingItems()).toEqual([]);
    expect(queue.withdraw(item.id)).toBeUndefined();
  });

  it("rebuilds only the withdrawn kind and keeps remaining order", () => {
    const first = user("one");
    const second = user("two");
    const agent = {
      cleared: "" as string,
      steered: [] as unknown[],
      followed: [] as unknown[],
      clearSteeringQueue() {
        this.cleared = "steer";
      },
      clearFollowUpQueue() {
        this.cleared = "follow_up";
      },
      steer(message: unknown) {
        this.steered.push(message);
      },
      followUp(message: unknown) {
        this.followed.push(message);
      },
    };
    rebuildAgentQueue(agent as never, "follow_up", [second]);
    expect(agent.cleared).toBe("follow_up");
    expect(agent.followed).toEqual([second]);
    expect(agent.steered).toEqual([]);
    expect(first.content).toBe("one");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/server test src/pi/run-queue.test.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: Implement the ledger and drain observer**

`createRunQueue` 为每项生成 `crypto.randomUUID()`。`pendingItems()` 先返回仍 pending 的 steer，再返回 follow_up，各自保持入队顺序。

`observeAgentQueues` 在活 `Agent` 实例上包装内部队列的 `drain`：Pi 1.11.0 的 `steeringQueue` / `followUpQueue` 在运行时是实例字段。包装后的 `drain` 先调用原方法，再对每条取出的消息调用 `queue.markApplied`。这样取出发生在 `message_start` 之前，随后到达的撤回会失败。

```ts
type DrainableQueue = {
  drain: () => AgentMessage[];
};

export function observeAgentQueues(agent: Agent, queue: RunQueue): void {
  const live = agent as Agent & {
    steeringQueue: DrainableQueue;
    followUpQueue: DrainableQueue;
  };
  wrapDrain(live.steeringQueue, queue);
  wrapDrain(live.followUpQueue, queue);
}

function wrapDrain(target: DrainableQueue, queue: RunQueue): void {
  const original = target.drain.bind(target);
  target.drain = () => {
    const drained = original();
    for (const message of drained) {
      queue.markApplied(message);
    }
    return drained;
  };
}

export function rebuildAgentQueue(
  agent: Agent,
  kind: "steer" | "follow_up",
  messages: AgentMessage[],
): void {
  if (kind === "steer") {
    agent.clearSteeringQueue();
    for (const message of messages) {
      agent.steer(message);
    }
    return;
  }
  agent.clearFollowUpQueue();
  for (const message of messages) {
    agent.followUp(message);
  }
}
```

`markApplied` 用同一条 `AgentMessage` 引用匹配。起始 `run` 用户消息不在清单中，因此不会误标。

`run-session.ts` 的 `onAgent` 仍由路由调用。路由在 `attachAgent` 后创建清单并 `observeAgentQueues`。`LiveRun` 增加 `queue?: RunQueue`。

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/server test src/pi/run-queue.test.ts`
Expected: PASS

---

### Task 3: Server WS enqueue, apply, withdraw

**Files:**
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `packages/server/src/routes/runs.test.ts`
- Modify: `packages/server/src/ws/run-hub.ts`

**Interfaces:**
- Consumes: Task 1 契约、Task 2 `RunQueue`
- Produces: WS 接受 `queue_withdraw`；入队/取出/撤回发出 `queue_updated`、`queue_item_applied`、`queue_withdrawn`

- [ ] **Step 1: Write the failing WS tests**

在 `packages/server/src/routes/runs.test.ts` 增加：

```ts
it("emits queue_updated after follow_up and queue_item_applied when consumed", async () => {
  const app = await appWithFaux(({ faux }) => {
    faux.setResponses([
      async () => {
        await abortableDelay(300);
        return fauxAssistantMessage("first");
      },
      fauxAssistantMessage("second"),
    ]);
  });
  const created = await app.inject({
    method: "POST",
    url: "/sessions",
    payload: { title: "queue-visible" },
  });
  const { id: sessionId } = created.json<CreateSessionResponse>();
  const ws = await app.injectWS("/ws");
  const events: RunEvent[] = [];
  ws.on("message", (data) => {
    events.push(JSON.parse(data.toString()) as RunEvent);
  });
  ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
  await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
  const runStart = events.find((event) => event.type === "run_start");
  const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
  ws.send(
    JSON.stringify({
      type: "follow_up",
      sessionId,
      runId,
      content: "queued later",
    }),
  );
  await expect
    .poll(() =>
      events.some(
        (event) =>
          event.type === "queue_updated" &&
          event.items.some((item) => item.content === "queued later"),
      ),
    )
    .toBe(true);
  await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
  expect(
    events.some(
      (event) =>
        event.type === "queue_item_applied" &&
        event.item.content === "queued later",
    ),
  ).toBe(true);
  ws.terminate();
});

it("withdraws one of two follow-ups and keeps the other", async () => {
  const app = await appWithFaux(({ faux }) => {
    faux.setResponses([
      async (_context, options) => {
        await abortableDelay(10_000, options?.signal);
        return fauxAssistantMessage("should-not-finish");
      },
      fauxAssistantMessage("kept"),
    ]);
  });
  const created = await app.inject({
    method: "POST",
    url: "/sessions",
    payload: { title: "queue-withdraw" },
  });
  const { id: sessionId } = created.json<CreateSessionResponse>();
  const ws = await app.injectWS("/ws");
  const events: RunEvent[] = [];
  ws.on("message", (data) => {
    events.push(JSON.parse(data.toString()) as RunEvent);
  });
  ws.send(JSON.stringify({ type: "run", sessionId, content: "please hang" }));
  await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
  const runStart = events.find((event) => event.type === "run_start");
  const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
  ws.send(JSON.stringify({ type: "follow_up", sessionId, runId, content: "drop me" }));
  ws.send(JSON.stringify({ type: "follow_up", sessionId, runId, content: "keep me" }));
  await expect
    .poll(() => {
      const updated = [...events].reverse().find((event) => event.type === "queue_updated");
      return updated && updated.type === "queue_updated" ? updated.items.length : 0;
    })
    .toBe(2);
  const latest = [...events].reverse().find((event) => event.type === "queue_updated");
  const dropId =
    latest && latest.type === "queue_updated"
      ? latest.items.find((item) => item.content === "drop me")?.id
      : undefined;
  ws.send(
    JSON.stringify({
      type: "queue_withdraw",
      sessionId,
      runId,
      itemId: dropId,
    }),
  );
  await expect
    .poll(() => events.some((event) => event.type === "queue_withdrawn"))
    .toBe(true);
  const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
  expect(
    session.json<GetSessionResponse>().messages.some((message) => message.content === "drop me"),
  ).toBe(false);
  expect(
    session.json<GetSessionResponse>().messages.some((message) => message.content === "keep me"),
  ).toBe(true);
  ws.terminate();
});
```

保留现有 `keeps an unconsumed follow-up user message after stop`。

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @agent2026/server test src/routes/runs.test.ts`
Expected: FAIL，尚未发出 `queue_updated`，且 `queue_withdraw` 被当成 invalid message。

- [ ] **Step 3: Wire enqueue, apply, and withdraw**

`isWsClientMessage` 接受：

```ts
if (message.type === "queue_withdraw") {
  return (
    typeof message.sessionId === "string" &&
    typeof message.runId === "string" &&
    typeof message.itemId === "string"
  );
}
```

`handleClientMessage` 在 `steer` / `follow_up` 旁处理 `queue_withdraw`。

`onAgent` 中：

```ts
onAgent: (agent) => {
  deps.hub.attachAgent(runId, agent);
  const queue = createRunQueue();
  deps.hub.attachQueue(runId, queue);
  observeAgentQueues(agent, queue);
  queue.onApplied((item) => {
    send(socket, { type: "queue_item_applied", runId, item });
    send(socket, { type: "queue_updated", runId, items: queue.pendingItems() });
  });
},
```

`handleQueuedMessage` 在 `steer` / `followUp` 之后：

```ts
const item = queue.enqueue({
  kind: request.type === "steer" ? "steer" : "follow_up",
  message,
  messageLineId,
  content: request.content,
  images: images.length > 0 ? images : undefined,
});
send(socket, {
  type: "interjection_accepted",
  runId: request.runId,
  itemId: item.id,
  kind: item.kind,
});
send(socket, {
  type: "queue_updated",
  runId: request.runId,
  items: queue.pendingItems(),
});
```

撤回：

1. `canAcceptInterjection` 失败则发 `error`，文案「当前没有可撤回的排队消息」。
2. `withInterjection` 内再次检查。
3. `queue.withdraw(itemId)` 若为空，发 `error`，文案「该条已生效或已不在队列中」。
4. `rebuildAgentQueue(agent, entry.kind, queue.pendingMessages(entry.kind))`。
5. `removeMessageById`；失败则把该项重新 `enqueue` 回原消息并 `rebuildAgentQueue`，再发 `error`。
6. 成功则发 `queue_withdrawn` 和 `queue_updated`。

`queue_withdraw` 失败只发 `error`，不发 `run_end`，也不发 `interjection_rejected`。

现有 `steer` / `follow_up` 成功路径继续发 `interjection_accepted`，并带上 `itemId` / `kind`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @agent2026/server test src/routes/runs.test.ts src/pi/run-queue.test.ts`
Expected: PASS。现有 follow-up / stop 测试继续通过。

---

### Task 4: Desktop projection and store

**Files:**
- Modify: `apps/desktop/src/lib/apply-run-event.ts`
- Modify: `apps/desktop/src/lib/apply-run-event.test.ts`
- Modify: `apps/desktop/src/stores/session-store.ts`
- Modify: `apps/desktop/src/stores/session-store.test.ts`

**Interfaces:**
- Consumes: Task 1 事件
- Produces:
  - `RunProjection.queue: QueueItem[]`
  - `applyRunEvent` 处理 `queue_updated` / `queue_item_applied` / `queue_withdrawn`
  - `sendMessage` 在 running 时、`sendFollowUp` 把乐观项放进 `run.queue`，不再 `appendUserMessage`
  - `withdrawQueued(itemId: string): boolean`

- [ ] **Step 1: Write the failing projection tests**

```ts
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
```

同步改 `session-store.test.ts`：运行中 `sendFollowUp` 后，用户气泡断言改为 `run.queue` 含该文本；`interjection_rejected` 从 `queue` 去掉对应乐观项。

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @agent2026/desktop test src/lib/apply-run-event.test.ts src/stores/session-store.test.ts`
Expected: FAIL，`queue` 不存在，且 follow-up 仍插入对话。

- [ ] **Step 3: Implement projection and store changes**

`emptyProjection` 增加 `queue: []`。`run_start` 与 `run_end` 把 `queue` 清成 `[]`。

```ts
case "queue_updated":
  next.queue = event.items;
  return next;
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
```

`shouldApplyRunEvent` 对 `queue_*` 与现有 `interjection_*` 一样，要求当前会话且 run 匹配。

`sendMessage` / `sendFollowUp` 在 running 分支：

```ts
const localId = crypto.randomUUID();
pendingInterjections.push({ id: localId, restoreStreaming: lastAssistantWasStreaming(previousRun) });
set((state) => ({
  run: {
    ...state.run,
    queue: [
      ...state.run.queue,
      {
        id: localId,
        kind: previousRun.status === "running" && /* steer path */ ? "steer" : "follow_up",
        content: trimmed,
        ...(images && images.length > 0 ? { images } : {}),
      },
    ],
  },
  error: null,
}));
```

`sendMessage` 的 running 分支 `kind` 为 `"steer"`；`sendFollowUp` 为 `"follow_up"`。

`interjection_accepted` 若带 `itemId`，把对应乐观项的 `id` 换成服务端 `itemId`。
`interjection_rejected` 从 `queue` 删除该乐观项。
`withdrawQueued` 仅在该项已有服务端 id（出现在最近一次 `queue_updated`）时发送 `queue_withdraw`。

`run_end` 后现有 `reloadSessionHistoryAfterRun` 会用历史消息重建对话；未消费项会出现在历史中。重载时 `queue` 保持 `[]`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @agent2026/desktop test src/lib/apply-run-event.test.ts src/stores/session-store.test.ts`
Expected: PASS

---

### Task 5: Queue strip UI and smoke

**Files:**
- Create: `apps/desktop/src/components/chat/queue-strip.tsx`
- Create: `apps/desktop/src/components/chat/queue-strip.test.ts`
- Modify: `apps/desktop/src/components/chat/composer.tsx`
- Modify: `apps/desktop/src/styles.css`
- Modify: `apps/desktop/e2e/workbench.smoke.spec.ts`

**Interfaces:**
- Consumes: `run.queue`、`withdrawQueued`
- Produces: 可见排队条与撤回按钮

- [ ] **Step 1: Write the failing markup test**

```ts
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "queue-strip.tsx"),
  "utf8",
);

describe("queue strip markup", () => {
  it("exposes queue selectors and kind labels", () => {
    expect(source).toContain("data-queue-strip");
    expect(source).toContain("data-queue-item");
    expect(source).toContain("data-queue-withdraw");
    expect(source).toContain("data-queue-kind");
    expect(source).toContain("data-queue-id");
    expect(source).toContain("下轮生效");
    expect(source).toContain("本轮结束后发送");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop test src/components/chat/queue-strip.test.ts`
Expected: FAIL，文件不存在。

- [ ] **Step 3: Implement the strip, composer mount, styles, and smoke**

`queue-strip.tsx` 在 `run.status === "running"` 且 `run.queue.length > 0` 时渲染。撤回按钮在 `item.id` 仍是客户端乐观 id、尚未被 `queue_updated` 换成服务端 id 时禁用。实现上：store 用 `confirmedQueueIds: Set<string>`，或乐观项使用 `pending:` 前缀，服务端 id 不含该前缀。

Composer 在 `<form>` 内、输入框上方插入 `<QueueStrip />`。

`styles.css` 增加 `.queue-strip`、`.queue-item`，颜色使用现有 `--glass-border` / `--muted-foreground`，不引入蓝色主色。

冒烟在现有 steer 测试后增加：

```ts
test("shows a queued follow-up and can withdraw it", async () => {
  await setPermissionMode(window, "ask_all");
  await createSession(window, `e2e-queue-${Date.now()}`);
  await sendMessage(
    window,
    "Use only the builtin read_file tool to read package.json. Then reply DONE.",
  );
  const permission = window.locator('[data-message-kind="permission"]');
  await expect(permission).toBeVisible({ timeout: 90_000 });
  await window.locator("[data-composer-input]").fill("E2E_QUEUE_DROP");
  await window.locator("[data-composer-follow-up]").click();
  await expect(window.locator("[data-queue-strip]")).toBeVisible();
  await expect(window.locator("[data-queue-item]")).toContainText("E2E_QUEUE_DROP");
  await expect(window.locator("[data-chat-list]")).not.toContainText("E2E_QUEUE_DROP");
  await window.locator("[data-queue-withdraw]").click();
  await expect(window.locator("[data-queue-strip]")).toHaveCount(0);
  await expect(window.locator("[data-chat-list]")).not.toContainText("E2E_QUEUE_DROP");
  await permission.locator('[data-permission-action="allow"]').click();
  await waitForRunStatus(window, "completed");
  await setPermissionMode(window, "default");
});
```

- [ ] **Step 4: Run unit tests, then e2e**

Run: `pnpm --filter @agent2026/desktop test`
Expected: PASS

Run: `pnpm --filter @agent2026/server test`
Expected: PASS

Run: `pnpm --filter @agent2026/desktop test:e2e`
Expected: PASS。若本机桌面冒烟依赖真实模型，沿用现有 e2e 启动方式；排队条文案不依赖模型产出。

- [ ] **Step 5: Verify in the desktop window**

启动桌面后：运行中点「结束后发送」，确认排队条出现且对话列表没有这条；点撤回后排队条和对话都不出现该文本。现有插话、停止、权限卡保持可用。

---

## Spec coverage

| 规格项 | 任务 |
|--------|------|
| 排队可见、区分 steer / follow_up | Task 4、Task 5 |
| 逐条撤回并保留其余顺序 | Task 2、Task 3 |
| 取走后进入对话 | Task 3、Task 4 |
| 停止后未消费消息留在历史 | Task 3 保留现有测试 |
| 共享契约与不透传 Pi 事件 | Task 1、Task 3 |
| 选择器与现有冒烟 | Task 5 |
| 错误处理：无 run、已取走、JSONL 删除失败 | Task 3 |
