# Pi 对话循环能力暴露 — 设计规格

**日期：** 2026-12-27  
**状态：** 已审阅，可实施  
**关联：**  
- `2026-12-25-pi-agent-kernel-design.md`（内核已换成 Pi；本规格把当时未暴露的对话循环能力接到客户端）  
- `2026-09-20-ask-all-permission-design.md`（权限确认卡与 `tool_start` 时机保持）  
- `2026-09-19-trace-panel-design.md`（Trace 仍只记录 generation / tool / permission）

**范围说明：** 桌面继续只通过现有 HTTP/WS 连接 Server。本轮把 Pi `Agent` 已支持、但工作台尚未露出的对话循环能力接到客户端：思考流、思考强度、运行中插话、本轮结束后再发、图片输入与历史缩略图。  
**不做：** `bash` / `edit` / `write`；把 Pi 原始事件透传给桌面；会话重命名 / 删除 / 分支；扩展 Pi 内置厂商目录；A2A / Hooks；改权限模式语义。

---

## 1. 目标与非目标

### 1.1 目标

1. 助手回复可展示可折叠的思考块，默认收起；没有思考内容时不渲染。
2. 思考强度可在设置中保存默认值，工作台可临时切换下一次运行所用强度。
3. 运行中输入框保持可用：默认发送为插话（`steer`），另提供「结束后发送」（`followUp`）。
4. 输入框可附图；会话历史重新打开后仍能看到缩略图。
5. 现有布局、系统标题栏、`data-*` 冒烟选择器、权限确认流程保持不变。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 启用 `bash` / `edit` / `write` | 当前产品仍不是编程 Agent |
| 透传 Pi `AgentEvent` | 桌面继续只消费共享 `RunEvent` |
| 会话分支、重命名、删除 | 属于会话管理，不在本轮对话循环范围 |
| 暴露 Pi 全量厂商目录 | 另开变更 |
| 把思考正文写入 Trace | Trace 面板本轮不改信息架构 |
| 用图片做记忆召回查询 | 召回仍只用本轮文本 |

### 1.3 成功判据

在现有桌面工作台中：能看到并展开思考块；能改默认与临时思考强度；运行中能插话和排队续发；能附图并在历史中看到缩略图；权限允许前仍不出现 `tool_start`；现有单测与 Electron 冒烟继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 本轮范围 | 对话循环：思考、插话、图片 |
| 插话语义 | 运行中默认 `steer`，同时提供 `followUp` |
| 思考展示 | 可折叠思考块，默认收起 |
| 思考强度入口 | 设置保存默认值，工作台可临时切换 |
| 图片 | 可附图，历史显示缩略图 |
| 接入方式 | 扩展现有 `RunEvent` / WS 契约，桌面不直接调用 Pi |
| 默认思考强度 | `off`，与当前 Pi `Agent` 默认一致 |
| 工具执行 | 继续 `sequential` |
| 自定义模型能力 | 未单独声明时，按支持图片和思考注册；上游拒绝则把错误返回客户端 |

---

## 3. 架构

```text
Desktop Composer / Workbench
    │  WS: run | steer | follow_up | permission_response
    │  HTTP: GET /sessions/:id  （含 thinking / images）
    ▼
packages/server routes/runs.ts
    │  持有当前 run 的活 Pi Agent
    │  prompt / steer / followUp / abort
    ▼
runPiSession + mapAgentEvent
    │  thinking_delta、message_delta、既有工具与权限事件
    ▼
JSONL 会话保存完整 Pi AgentMessage
```

- Renderer 不 import Pi。
- 每个进行中的 run 在 Server 保存 `{ runId, sessionId, agent }`。`steer` / `followUp` 必须打到这个活实例。
- `RunHub` 继续负责 abort；停止时同时 `agent.abort()`，并 `clearAllQueues()`。
- 思考强度默认值写入 `config.yaml` 的 `agents.default.thinkingLevel`。工作台临时值只随当次 `run` 消息上传，不写回配置。

---

## 4. 契约

### 4.1 思考强度

取值与 Pi 一致：

`off` | `minimal` | `low` | `medium` | `high` | `xhigh` | `max`

界面文案：关闭 / 最小 / 低 / 中 / 高 / 极高 / 最大。

### 4.2 图片附件

```ts
type ImageAttachment = {
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  data: string; // base64，不含 data URL 前缀
};
```

限制：每次最多 4 张，单张解码后不超过 4MB。`content` 仍为文本；允许只发图片、文本为空。文本和图片都空则客户端不发送。

### 4.3 客户端 WS 消息

保留现有：

```ts
{ type: "run"; sessionId: string; content: string; images?: ImageAttachment[]; thinkingLevel?: ThinkingLevel }
{ type: "permission_response"; requestId: string; allow: boolean; scope?: "once" | "session" }
```

新增：

```ts
{ type: "steer"; sessionId: string; runId: string; content: string; images?: ImageAttachment[] }
{ type: "follow_up"; sessionId: string; runId: string; content: string; images?: ImageAttachment[] }
```

规则：

- 空闲时只能发 `run`。`run` 可带本次 `thinkingLevel`；省略则用设置默认值。
- 运行中主发送使用 `steer`；「结束后发送」使用 `follow_up`。
- `steer` / `follow_up` 的 `runId`、`sessionId` 必须对应当前进行中的 run，否则返回错误，且不新开一轮。
- 旧客户端只发 `sessionId` + `content` 的 `run` 仍然有效。

### 4.4 下行事件

在现有 `RunEvent` 上新增：

```ts
{ type: "thinking_delta"; runId: string; delta: string }
```

`mapAgentEvent` 将 Pi `message_update.assistantMessageEvent.type === "thinking_delta"` 映射为该事件。`text_delta` 仍映射为 `message_delta`。不新增 `thinking_start` / `thinking_end` 桌面事件；思考块在第一条 `thinking_delta` 时创建，在对应助手文本或 `run_end` 时结束流式状态。

### 4.5 会话读取

`MessageDto` 增加可选字段：

```ts
thinking?: string;
images?: ImageAttachment[];
```

- 用户消息：`content` 为文本，`images` 为附图。
- 助手消息：`content` 为可见文本，`thinking` 为思考正文。思考被安全过滤隐藏时，`thinking` 使用固定说明「思考内容已隐藏」，不回传签名或密文。
- 历史投影不得再把图片或思考丢掉。蒸馏投影继续只用可见文本，不把思考或图片写入记忆。

---

## 5. 界面

### 5.1 工作台

- 运行中输入框、附图和发送保持可用。
- 运行中主按钮文案为「插话」，并显示「结束后发送」。空闲时主按钮仍为「发送」，不显示「结束后发送」。
- 附图控件使用现有文件选择；发送前显示可移除预览。
- 顶栏模型选择旁增加思考强度选择。它只改工作台临时值，应用重新加载后回到设置默认值。切换后的强度用于下一次 `run`；进行中的 run 以及该 run 上的插话、结束后发送，仍使用该 run 开始时的强度。
- 用户气泡显示文本和缩略图。助手气泡上方如有思考，显示默认收起的「思考」块。
- 现有选择器保留：`data-composer`、`data-composer-input`、`data-composer-send`、`data-stop-run`、`data-message`、`data-message-kind`、`data-chat-pane`。新增选择器：`data-composer-attach`、`data-composer-follow-up`、`data-thinking-block`、`data-thinking-level`、`data-message-image`。

### 5.2 设置

Agent 分区增加默认思考强度。保存后下一轮 `run` 生效。工作台临时值不因这次保存被立刻改写；下一次打开工作台或重新加载后读取新默认值。

---

## 6. 运行时行为

1. `run` 开始时创建 Pi `Agent`，设置 `thinkingLevel`，然后 `prompt(text, images)`。
2. 用户消息在 `prompt` 前写入 JSONL，内容包含文本和图片，与当前「先落用户消息」一致。
3. 运行中 `steer` / `follow_up` 把对应 user 消息写入同一会话 JSONL，再调用 `agent.steer` 或 `agent.followUp`。队列模式使用 Pi 默认 `one-at-a-time`。
4. 插话和排队消息属于当前 `runId`，不发新的 `run_start`。
5. `runPiSession` 必须把活 `Agent` 交回 run 路由，不能在 `prompt` 返回后立刻丢弃，否则排队的 `followUp` 无法执行。实现上以 `agent.prompt` / 后续队列全部沉降为该 run 结束点。
6. 当前模型 `reasoning !== true` 且本次强度不是 `off`：该 run 失败。强度为 `off` 时不因模型不支持思考而失败。
7. 当前模型 `input` 不含 `image` 且本次带图：该请求失败。
8. 官方目录模型使用目录中的 `input` 与 `reasoning`。自定义模型和官方目录之外的补登记模型，未声明能力时按支持图片和思考注册。
9. 停止：abort 当前 run，清空 steer / follow-up 队列，权限等待按现有取消语义结束。
10. 权限：`beforeToolCall` 不变；`tool_start` 仍只在允许后发出；拒绝只发 `tool_end`。

---

## 7. 错误处理

| 情况 | 行为 |
|------|------|
| 图片类型非法、超过 4 张、单张超过 4MB、base64 无法解码 | 该次发送失败，对话显示原因；输入框文本和预览保留 |
| 模型不支持图片却带图 | 失败，不丢图后改发纯文本 |
| 模型不支持思考且强度不是 `off` | 失败，说明模型不支持该思考强度 |
| `steer` / `follow_up` 无匹配 run 或会话不一致 | 返回错误，不影响其他会话 |
| 运行中再发 `run` | 拒绝，提示当前会话已有进行中的运行 |
| 用户停止 | abort，清队列，`run_end.reason=stopped` |
| 会话 JSONL 损坏 | 该会话接口失败，不静默丢弃图片或思考 |
| WS 断开 | 仍 abort 该 socket 上的 run，与现在一致 |

错误通过现有 `error` 事件或会话 `error` 状态展示。校验失败且尚未 `run_start` 时，不把会话标成一次成功运行。

---

## 8. 测试与验收

### 8.1 自动化

- Server：思考增量映射；`steer` / `follow_up`；带图 `prompt`；非法图片；模型不支持图片或思考；停止时清队列；历史投影含 `thinking` 与 `images`；旧 `run` 消息仍可用。
- Desktop：`thinking_delta` 生成默认收起的思考块；运行中主发送走 `steer`；历史消息渲染缩略图；设置可保存默认思考强度。
- 现有权限、停止、Trace、MCP 冒烟继续通过。
- 新增冒烟：思考块可展开；运行中插话不会新开一轮无关 `run_start`。
- 测试继续使用假模型，不打真实网，不依赖真实 API Key。

### 8.2 手工

- 支持思考的模型能看到默认收起的思考块，展开后内容完整。
- 设置改默认强度后，新开一轮使用新默认值；工作台临时切换只影响下一次新开的运行，不改变已经开始的运行。
- 工具运行中插话，当前工具结束后方向改变。
- 「结束后发送」在本轮完成后自动继续。
- 附图发送后，刷新或重开会话仍能看到缩略图。
- `ask_all` 下允许与拒绝行为与现在一致。

---

## 9. 实施边界

- 主要改动面：`packages/shared` 契约、`packages/server` 的 run / 会话投影 / 模型注册、`apps/desktop` 工作台与设置。
- 不改 `packages/server` 记忆写入白名单，不改 MCP 工具命名，不改窗口材质与玻璃视觉体系。
- 用户未要求时不提交 git。
