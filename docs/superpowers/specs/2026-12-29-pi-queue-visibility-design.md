# Pi 排队可见与逐条撤回 — 设计规格

**日期：** 2026-12-29  
**状态：** 已审阅，可实施  
**关联：**  
- `2026-12-27-pi-loop-capabilities-design.md`（已暴露 `steer` / `followUp`；当时未做排队可见与撤回）  
- `2026-12-25-pi-agent-kernel-design.md`（Desktop 只走 HTTP/WS，不直接调用 Pi）  
- `2026-09-20-ask-all-permission-design.md`（权限确认卡与 `tool_start` 时机保持）

**范围说明：** Pi `Agent` 已能排队插话和本轮结束后再发，并能预览、清空队列。工作台目前把尚未生效的排队消息立刻画成普通用户气泡，也看不到、撤不回单条排队。本轮把排队清单和逐条撤回到客户端。桌面继续只通过现有 HTTP/WS 连接 Server。  
**不做：** 改队列模式（继续 Pi 默认 `one-at-a-time`）；工具并行；`bash` / `edit` / `write`；把 Pi 原始事件透传给桌面；会话分支；模型能力目录；工具耗时；A2A / Hooks；改权限模式语义；改布局、系统标题栏和玻璃视觉。

---

## 1. 目标与非目标

### 1.1 目标

1. 运行中能看到尚未被内核取走的插话和「结束后发送」，并区分两者。
2. 每条尚未取走的排队消息可以单独撤回；其余排队消息保留原顺序。
3. 内核取走某条后，该条进入对话，成为普通用户消息。
4. 停止运行后，尚未消费的排队消息仍留在会话历史中，与现有行为一致。
5. 现有布局、系统标题栏、`data-*` 冒烟选择器、权限确认流程保持不变。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 一次清空全部排队 | 已确认做逐条撤回 |
| 改 `steeringMode` / `followUpMode` | 继续一次一条，避免本轮扩大调度语义 |
| 只靠客户端本地排队 | 撤回必须真正从内核队列和会话记录中去掉 |
| 只展示 `peekQueuedMessages` 的下一条 | 默认一次一条时，预览看不到其余排队项 |
| 透传 Pi `AgentEvent` | 桌面继续只消费共享 `RunEvent` |

### 1.3 成功判据

在现有桌面工作台中：运行中插话或结束后发送后，消息出现在排队条而不是对话列表；能逐条撤回；被内核取走的消息进入对话；停止后未消费消息仍在历史中；权限允许前仍不出现 `tool_start`；现有单测与 Electron 冒烟继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 本轮范围 | 排队可见 + 逐条撤回 |
| 事实来源 | 服务端为当前运行维护带编号的排队清单 |
| 插话语义 | 运行中默认 `steer`，同时提供 `followUp`，与现在一致 |
| 撤回粒度 | 逐条；内核没有按单条删除接口，服务端按剩余项重建对应队列 |
| 接入方式 | 扩展现有 `RunEvent` / WS 契约，桌面不直接调用 Pi |
| 队列模式 | 继续 `one-at-a-time` |
| 工具执行 | 继续 `sequential` |
| 停止后未消费消息 | 继续留在会话历史 |

---

## 3. 架构

```text
Desktop Composer / Queue strip
    │  WS: run | steer | follow_up | queue_withdraw | permission_response
    │  HTTP: GET /sessions/:id
    ▼
packages/server routes/runs.ts
    │  持有当前 run 的活 Pi Agent 与排队清单
    │  prompt / steer / followUp / 按剩余项重建队列 / abort
    ▼
runPiSession + 清单状态
    │  queue_updated / queue_item_applied / queue_withdrawn
    ▼
JSONL 会话保存完整 Pi AgentMessage
```

- Renderer 不 import Pi。
- 每个进行中的 run 在 Server 保存 `{ runId, sessionId, agent, queue }`。`steer` / `followUp` / `queue_withdraw` 必须打到这个活实例。
- 服务端清单是排队条的唯一事实来源。Pi `peekQueuedMessages` 在默认模式下只返回下一条，不能单独支撑完整列表。
- `RunHub` 继续负责 abort。停止时同时 `agent.abort()`，并 `clearAllQueues()`。
- 入队、取出、撤回共用该 run 的串行处理：现有 `withInterjection` 继续串行入队和撤回；内核取出排队消息时，必须在发出对应对话事件前把清单项标为已生效。取出之后到达的撤回失败。

---

## 4. 契约

### 4.1 排队项

```ts
type QueueItem = {
  id: string;
  kind: "steer" | "follow_up";
  content: string;
  images?: ImageAttachment[];
};
```

`id` 由服务端生成。`content` / `images` 与当次插话或结束后发送的载荷一致。

### 4.2 客户端 WS 消息

保留现有：

```ts
{ type: "run"; sessionId: string; content: string; images?: ImageAttachment[]; thinkingLevel?: ThinkingLevel }
{ type: "steer"; sessionId: string; runId: string; content: string; images?: ImageAttachment[] }
{ type: "follow_up"; sessionId: string; runId: string; content: string; images?: ImageAttachment[] }
{ type: "continue"; sessionId: string; thinkingLevel?: ThinkingLevel }
{ type: "permission_response"; requestId: string; allow: boolean; scope?: "once" | "session" }
{ type: "user_answer"; requestId: string; answer: string }
```

新增：

```ts
{ type: "queue_withdraw"; sessionId: string; runId: string; itemId: string; requestId?: string }
```

规则：

- 空闲时只能发 `run`。
- 运行中主发送使用 `steer`；「结束后发送」使用 `follow_up`。
- `steer` / `follow_up` / `queue_withdraw` 的 `runId`、`sessionId` 必须对应当前进行中的 run，否则返回错误，且不新开一轮。
- 只有清单中仍为待生效的项可以撤回。
- 旧客户端不发 `queue_withdraw` 时，现有插话和结束后发送仍然有效。

### 4.3 下行事件

保留：

```ts
{ type: "interjection_accepted"; runId: string }
{ type: "interjection_rejected"; runId: string; message: string }
```

`interjection_accepted` 增加可选字段，旧客户端可忽略：

```ts
{ type: "interjection_accepted"; runId: string; itemId?: string; kind?: "steer" | "follow_up" }
```

新增：

```ts
{ type: "queue_updated"; runId: string; items: QueueItem[] }
{ type: "queue_item_applied"; runId: string; item: QueueItem }
{ type: "queue_withdrawn"; runId: string; itemId: string }
```

规则：

- 接受入队后立刻发 `queue_updated`，`items` 为当前仍待生效的完整清单，顺序为先插话队列、后续发队列，各自保持入队顺序。
- 内核取走某条后，先把该项标为已生效，再发 `queue_item_applied`，再发一份更新后的 `queue_updated`。
- 撤回成功发 `queue_withdrawn`，再发一份更新后的 `queue_updated`。
- 撤回失败发 `error`，清单不变，不发 `queue_withdrawn`。
- 本轮 `run_start` 使用的起始用户消息不属于排队清单。
- 不把 Pi `message_start` 或其他原始事件发给桌面。

### 4.4 会话读取

`GET /sessions/:id` 不新增排队字段。运行中的排队状态只通过当前 WS 事件同步。运行结束后，客户端继续重载会话历史。

---

## 5. 界面

### 5.1 排队条

- 输入框上方增加排队条。仅当当前运行的清单非空时显示。
- 每条显示类型和正文：`steer` 标「下轮生效」，`follow_up` 标「本轮结束后发送」。
- 有附图时使用现有消息缩略图样式。
- 每条右侧提供撤回。服务端尚未返回 `itemId` 前，该条可显示为待确认，撤回按钮不可用。
- 运行中点「插话」或「结束后发送」后，输入框清空，消息进入排队条，不立刻出现在对话列表。
- 顶栏继续显示「插话已接受」或「插话未接受」。
- 收到 `queue_item_applied` 后，该条从排队条消失，并作为普通用户消息进入对话。
- 收到 `queue_withdrawn` 后，该条从排队条消失，对话里也不留下这条。
- 停止、本轮结束或 WS 断开后，排队条收起。客户端继续按现有逻辑重载会话历史；停止后尚未消费的消息出现在历史中。

### 5.2 选择器

现有选择器保留：`data-composer`、`data-composer-input`、`data-composer-send`、`data-composer-follow-up`、`data-stop-run`、`data-interjection-status`、`data-message`、`data-message-kind`、`data-chat-pane`。

新增：`data-queue-strip`、`data-queue-item`、`data-queue-withdraw`。`data-queue-item` 同时带 `data-queue-kind="steer" | "follow_up"` 和 `data-queue-id`。

---

## 6. 运行时行为

1. `run` 开始时创建 Pi `Agent`，行为与现在一致。起始用户消息仍在 `prompt` 前写入 JSONL，不进入排队清单。
2. 运行中 `steer` / `follow_up` 先写入同一会话 JSONL，再调用 `agent.steer` 或 `agent.followUp`，再写入清单并发出 `queue_updated`。
3. 队列模式使用 Pi 默认 `one-at-a-time`。插话队列先于续发队列被消费。
4. 内核取出排队消息时，对应该条起始用户消息的清单项标为已生效。匹配使用入队时保存的同一条 user 消息，起始 `run` 用户消息不匹配清单。
5. 撤回时，若该项仍待生效：从对应 Pi 队列重建剩余项，删除该条 JSONL 记录，移出清单。重建只动被撤回项所属的那一条队列，另一条队列保持不动。
6. 插话和排队消息属于当前 `runId`，不发新的 `run_start`。
7. `runPiSession` 继续把活 `Agent` 交回 run 路由，并等到排队消息全部沉降后才结束该 run。
8. 停止：abort 当前 run，清空 steer / follow-up 队列，关闭继续接收。已写入 JSONL 且尚未被内核取走的用户消息按现有 `completedSessionMessages` 规则保留。
9. 权限：`beforeToolCall` 不变；`tool_start` 仍只在允许后发出；拒绝只发 `tool_end`。
10. 运行结束后客户端重载会话历史。排队条状态在重载后清空。

---

## 7. 错误处理

| 情况 | 行为 |
|------|------|
| `steer` / `follow_up` 无匹配 run 或会话不一致 | 返回错误，不影响其他会话；不入清单 |
| 图片或对比工具校验失败 | 该次发送失败，不入清单；输入框按现有插话失败处理恢复 |
| `queue_withdraw` 无匹配 run、会话不一致、队列已关闭 | 返回错误，清单不变 |
| `itemId` 不存在，或该项已被内核取走 | 返回错误，说明该条已生效或已不在队列中 |
| 撤回时 JSONL 记录删除失败 | 返回错误；若内核队列已重建，必须把该项重新入队并保持清单不变 |
| 用户停止 | abort，清内核队列，`run_end.reason=stopped`；未消费用户消息留在历史 |
| WS 断开 | 仍 abort 该 socket 上的 run，与现在一致；排队条收起 |
| 运行中再发 `run` | 拒绝，提示当前会话已有进行中的运行 |

错误通过现有 `error` 事件或会话 `error` 状态展示。校验失败且尚未入队时，不把该条写进会话历史。

---

## 8. 测试与验收

### 8.1 自动化

- Server：接受 `steer` / `follow_up` 后发出带完整 `items` 的 `queue_updated`；内核取走后发出 `queue_item_applied`；逐条撤回后剩余项仍按原顺序可被消费；撤回已取走或不存在的项失败；停止时清内核队列，未消费用户消息仍留在会话中；旧 `steer` / `follow_up` 消息仍可用。
- Desktop：`queue_updated` 渲染排队条；插话和结束后发送不再立刻插入对话列表；`queue_item_applied` 把该条移入对话；`queue_withdrawn` 去掉该条；`parseRunEvent` 识别新事件。
- 现有权限、停止、Trace、思考、插话冒烟继续通过。
- 新增冒烟：运行中结束后发送后出现 `data-queue-strip`；撤回后该条不再出现在排队条和对话中。
- 测试继续使用假模型，不打真实网，不依赖真实 API Key。

### 8.2 手工

- 工具运行中插话，排队条显示「下轮生效」；当前工具结束后该条进入对话并改变方向。
- 「结束后发送」在本轮完成前留在排队条，完成后自动继续。
- 连续排两条结束后发送，撤回第一条后，只执行剩下那一条。
- 停止运行后，尚未取走的排队消息仍出现在会话历史中。
- `ask_all` 下允许与拒绝行为与现在一致。

---

## 9. 实施边界

- 主要改动面：`packages/shared` 契约、`packages/server` 的 run / 排队清单 / 会话落盘、`apps/desktop` 工作台排队条与 WS 客户端。
- 不改 `packages/server` 记忆写入白名单，不改 MCP 工具命名，不改窗口材质与玻璃视觉体系。
- 不在本轮改思考、图片、压缩、继续、会话管理和模型切换。
