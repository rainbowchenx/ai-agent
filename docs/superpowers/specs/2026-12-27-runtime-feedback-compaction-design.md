# 运行反馈与上下文压缩 — 设计规格

**日期：** 2026-12-27  
**状态：** 已审阅，可实施  
**关联：**  
- `2026-12-27-pi-loop-capabilities-design.md`（思考、插话、图片已暴露）  
- `2026-12-27-session-management-design.md`（会话重命名 / 删除已合入；删除时需同时去掉压缩旁路文件）  
- `2026-09-19-trace-panel-design.md`（Trace 仍记录 generation / tool / permission）  
- `2026-09-20-ask-all-permission-design.md`（`tool_start` 仍只在允许后发出）

**范围说明：** 桌面继续只通过现有 HTTP/WS 连接 Server。本轮把 Pi 已有、但工作台尚未露出的运行反馈接到客户端，并在接近上下文窗口时自动压缩发给模型的上下文。JSONL 仍保存完整原文。  
**不做：** 会话分支；厂商目录；`bash` / `edit` / `write`；用户停止后的继续；手动压缩按钮；改权限模式语义；改布局、系统标题栏和玻璃视觉。

---

## 1. 目标与非目标

### 1.1 目标

1. 助手气泡显示该条用量；Trace 显示本 run 合计。
2. 工具卡在执行中实时显示中间输出；没有中间结果时仍显示「执行中」。
3. 仅当最近一次 run 因错误结束时，对话区出现「继续」，从断点接着跑且不新增用户消息。
4. 估算上下文达到模型窗口 80% 时自动摘要较早消息，始终保留最近 4 轮原文。
5. 重新打开会话仍能看到完整历史；发给模型的上下文可以是「摘要 + 最近原文」。
6. 现有布局、系统标题栏、`data-*` 冒烟选择器、权限确认流程保持不变。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 用户停止后继续 | 用户选择只在 error 后继续 |
| 手动压缩按钮 | 用户选择自动摘要 |
| 压缩时改写 JSONL | 用户选择保留完整可回看历史 |
| 会话分支、厂商目录、编程工具 | 不在本轮 |
| 把思考正文写入 Trace | 上一轮已排除 |

### 1.3 成功判据

工作台能看到助手用量和 Trace 合计；工具执行中能看到中间输出；失败后能点「继续」接着跑；长对话会自动压缩且旧消息仍可回看。现有单测与 Electron 冒烟继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 本轮范围 | 运行反馈 + 上下文压缩一起做 |
| 接入方式 | 扩展 `RunEvent` / WS / `MessageDto`；桌面不直接调用 Pi |
| 用量位置 | 助手气泡显示该条；Trace 显示本 run 合计 |
| 工具进度 | 执行中展示部分输出 |
| 继续 | 仅 error 结束后显示按钮 |
| 压缩策略 | 自动摘要，保留最近 4 轮原文 |
| 压缩触发 | 估算达到窗口 80% |
| 压缩后历史 | JSONL 保留全文，只改发给模型的上下文 |

---

## 3. 架构

```text
Desktop Chat / Trace / Composer
    │  WS: run | continue | steer | follow_up | permission_response
    │  HTTP: GET /sessions/:id  （含 usage）
    ▼
packages/server routes/runs.ts
    │  continue 不追加用户消息
    │  请求前读取压缩旁路，必要时先摘要
    ▼
runPiSession + mapAgentEvent
    │  usage、tool_progress、context_compacted
    ▼
JSONL 全文 + {sessionId}.compact.json 旁路
```

- Renderer 不 import Pi。
- 压缩旁路与 JSONL 同目录：`~/.agent2026/pi-sessions/{sessionId}.compact.json`。
- 删除会话时同时删除 JSONL、Trace 和该旁路文件。
- 蒸馏仍只用可见文本，不把用量、压缩摘要或思考写入记忆。

---

## 4. 契约

### 4.1 用量

```ts
type MessageUsage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  costTotal?: number;
};
```

`MessageDto` 增加可选 `usage?: MessageUsage`。仅助手消息填写。历史投影从 Pi assistant `usage` 读取；字段缺失则省略。

下行新增：

```ts
{ type: "usage"; runId: string; usage: MessageUsage }
```

在一条助手消息完成时发出。桌面把它写到当前助手气泡。同一 run 可多次发出。

Trace：generation span 结束时把该条用量写入 span metadata。`GET /runs/:runId/trace` 的 span 可带 `usage`。桌面把该 run 各 generation 的 `totalTokens` 与 `costTotal` 累加，显示为 run 合计。

### 4.2 工具进度

```ts
{ type: "tool_progress"; runId: string; toolCallId: string; name: string; text: string }
```

`mapAgentEvent` 将 Pi `tool_execution_update` 映射为该事件。`text` 为当前部分结果的可见文本。`tool_start` 时机不变。

### 4.3 继续

```ts
{ type: "continue"; sessionId: string }
```

规则：

- 仅空闲会话可发。忙碌则拒绝，提示当前会话已有进行中的运行。
- 该会话最近一次 Trace run 必须是 `error`。`completed` / `stopped` 拒绝。
- 不追加新的用户消息。
- 若 JSONL 末尾是失败的 assistant 消息，构造模型上下文时去掉这条失败 assistant，再调用 Pi `continue()`。JSONL 仍保留该失败消息，界面也能继续看到错误卡。
- 去掉失败 assistant 后，末尾必须是 user 或 toolResult，否则拒绝。
- 继续会新开 `runId`，走现有 `run_start` 与后续事件。
- 继续使用当前默认模型，以及工作台当前选择的思考强度。

### 4.4 压缩

压缩旁路：

```ts
type SessionCompactState = {
  summary: string;
  compactedThroughMessageId: string;
  keptFromMessageId: string;
  updatedAt: string;
};
```

- `compactedThroughMessageId`：已被摘要覆盖的最后一条 JSONL 消息。
- `keptFromMessageId`：最近 4 轮原文的第一条消息 id。一轮 = 一条 user 消息及其后直到下一条 user 之前的 assistant / tool 消息。
- 发给模型的上下文 = 一条摘要消息 + JSONL 中从 `keptFromMessageId` 到末尾的原文。若继续时去掉了失败 assistant，模型上下文同样去掉它。
- `GET /sessions/:id` 仍投影全部 JSONL 消息，不把摘要插进历史列表。

下行新增：

```ts
{ type: "context_compacted"; runId: string; message: string }
```

`message` 固定为「已压缩较早上下文，完整记录仍可回看」。

触发：每次即将向模型发请求前估算。优先用最近一条助手 `usage.totalTokens`，再加上其后新增消息的粗估（字符数 / 4）。没有用量时，用全部待发送文本的字符数 / 4。窗口取当前模型 `contextWindow`，缺失时按 128000。估算值 ≥ 窗口 80% 且可保留的原文超过 4 轮时压缩。

摘要调用当前模型，提示只压缩「摘要将替换的那些旧消息」，要求保留未完成事项、关键结论和用户约束。摘要失败则本轮 run 失败。

再次压缩时，把旧摘要和上次保留、但已滑出最近 4 轮的原文一起纳入新摘要。

---

## 5. 界面

### 5.1 选择器

保留现有：`data-composer`、`data-composer-input`、`data-composer-send`、`data-stop-run`、`data-message`、`data-tool-card`、`data-thinking-block`、`data-run-status`。

新增：`data-message-usage`、`data-run-usage`、`data-tool-progress`、`data-continue-run`、`data-context-compacted`。

### 5.2 用量

- 助手气泡底部一行弱化文字：`输入 {input} · 输出 {output} · 合计 {totalTokens}`。有 `costTotal` 时追加 ` · {costTotal}`。
- 无用量不渲染该行。
- Trace 在 `data-run-status` 旁显示本 run 合计；没有用量则不显示。

### 5.3 工具进度

- 执行中工具卡保持展开。
- `tool_progress` 更新 `data-tool-progress` 区域。
- `tool_end` 后显示最终结果，中间输出可被替换。

### 5.4 继续

- 当前会话最近一次 run 为 error、且当前无进行中 run 时，输入框上方显示「继续」。
- 点击发送 `continue`，不清空草稿。
- 继续开始后按钮消失。stopped / completed 不显示。

### 5.5 压缩说明

- 收到 `context_compacted` 后，在当前实时对话列表插入说明条。
- 重新打开会话不强制插入历史压缩条。

---

## 6. 运行时行为

1. `run` 与 `continue` 开始前都读取 JSONL 与压缩旁路，必要时先压缩再请求模型。
2. 压缩发生在 `run_start` 之后、第一次模型请求之前；成功则发 `context_compacted`。
3. 插话 / follow-up 仍属于当前 run；该 run 内后续请求继续使用已更新的压缩上下文。
4. 权限、停止、`tool_start` 时机、思考、图片、会话重命名删除保持现语义。
5. 删除会话：JSONL 删除成功后删除 `{sessionId}.compact.json`；旁路本就不存在不算失败。
6. 旁路损坏：该会话本轮失败，不回退为未压缩全文去请求模型。

---

## 7. 错误处理

| 情况 | 行为 |
|------|------|
| 模型或运行失败 | `error` + `run_end.reason=error`；显示「继续」 |
| 用户停止 | `run_end.reason=stopped`；不显示「继续」 |
| `continue` 时会话忙碌 | 拒绝，不新开一轮 |
| 最近一次不是 error，或去掉失败 assistant 后无法 continue | 拒绝 |
| 用量缺失 | 不显示用量 |
| 工具无中间输出 | 保持「执行中」直到 `tool_end` |
| 摘要失败 | 本轮失败，JSONL 原文不动 |
| 旁路损坏 | 本轮失败 |
| 删除会话 | JSONL、Trace、旁路一并去掉 |

---

## 8. 测试与验收

### 8.1 自动化

- Server：usage 映射与历史投影；`tool_progress`；error 后 continue 不新增用户消息；stopped 后 continue 拒绝；忙碌 continue 拒绝；80% 触发压缩并保留最近 4 轮；摘要失败不改 JSONL；删除会话去掉旁路。
- Desktop：气泡用量；Trace 合计；工具中间输出；error 后出现继续、stopped 后不出现；压缩说明条。
- 现有权限、停止、Trace、MCP、思考、插话、会话管理冒烟继续通过。
- 新增冒烟：可用 JSONL 夹具展示历史用量；可用注入的 error 状态验证继续按钮。压缩可用把窗口临时视为很小的测试钩子，或在 Server 单测覆盖，不依赖真实长对话。
- 测试继续使用假模型，不打真实网。

### 8.2 手工

- 支持用量的模型能在气泡和 Trace 看到数字。
- 有中间输出的工具在执行中会更新卡片。
- 失败后点继续，从断点接着跑。
- 上下文接近窗口后，下一轮先压缩，旧消息仍能在历史中看到。

---

## 9. 实施边界

- 主要改动面：`packages/shared` 契约、`packages/server` 的 run / 投影 / 压缩 / Trace 用量、`apps/desktop` 对话、工具卡、Trace 与 session store。
- 不改 MCP 工具命名、记忆写入白名单、窗口材质与玻璃视觉。
- 用户未要求时不提交 git。
