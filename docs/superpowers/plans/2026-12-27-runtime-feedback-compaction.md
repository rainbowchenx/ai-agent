# Runtime Feedback and Compaction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把用量、工具中间输出、失败后继续、以及 80% 窗口自动摘要压缩接到现有桌面工作台。

**Architecture:** 桌面继续只走 HTTP/WS。Server 把 Pi `message_end` 用量和 `tool_execution_update` 映射为新 `RunEvent`。压缩结果写入 `{sessionId}.compact.json`，JSONL 保留全文。`continue` 不追加用户消息，去掉末尾失败 assistant 后调用 Pi `continue()`。

**Tech Stack:** TypeScript、Vitest、Fastify WebSocket、`@earendil-works/pi-agent-core@1.11.0`、`@earendil-works/pi-ai@1.11.0`、React 19、Playwright Electron。

## Global Constraints

- 桌面 Renderer 不得 import Pi；只走现有 HTTP/WS。
- 继续仅在最近一次 run 为 `error` 且会话空闲时可用；`stopped` / `completed` 不显示「继续」。
- 压缩触发：估算 ≥ 窗口 80%；保留最近 4 轮原文；窗口缺省 128000。
- JSONL 不因压缩改写；`GET /sessions/:id` 仍返回全部历史。
- `tool_start` 只在权限允许后发出。
- 现有 `data-composer`、`data-composer-input`、`data-composer-send`、`data-stop-run`、`data-message`、`data-tool-card`、`data-thinking-block`、`data-run-status` 不得改名或删除。
- 新增选择器固定为 `data-message-usage`、`data-run-usage`、`data-tool-progress`、`data-continue-run`、`data-context-compacted`。
- 测试使用 faux / 临时目录，不打真实网。
- 用户未要求时不要 `git commit`。
- 不改布局、系统标题栏、玻璃视觉、MCP 工具命名、记忆写入白名单。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `packages/shared/src/api.ts` | `MessageUsage`、`ContinueWsRequest`、扩展 `MessageDto` / `WsClientMessage` / Trace span |
| `packages/shared/src/events.ts` | `usage`、`tool_progress`、`context_compacted` |
| `packages/shared/src/index.ts` | 导出新类型 |
| `packages/server/src/pi/project-message.ts` | 投影助手 `usage` |
| `packages/server/src/pi/map-agent-event.ts` | 映射 usage 与 tool_progress |
| `packages/server/src/pi/session-compact.ts` | 旁路读写、估算、摘要、拼模型上下文 |
| `packages/server/src/pi/run-session.ts` | 支持 continue、压缩后的 messages |
| `packages/server/src/routes/runs.ts` | 处理 `continue`，run 前压缩 |
| `packages/server/src/routes/sessions.ts` | 删除会话时去掉旁路 |
| `packages/server/src/trace/run-trace-recorder.ts` | generation 结束写入 usage |
| `packages/server/src/store/sqlite-trace-port.ts` | 投影 span.usage |
| `apps/desktop/src/lib/ws-client.ts` | 发送 continue，解析新事件 |
| `apps/desktop/src/lib/apply-run-event.ts` | 用量、工具进度、压缩说明 |
| `apps/desktop/src/components/chat/message-bubble.tsx` | 用量行 |
| `apps/desktop/src/components/chat/tool-card.tsx` | 中间输出 |
| `apps/desktop/src/components/chat/composer.tsx` | 继续按钮 |
| `apps/desktop/src/components/chat/run-details.tsx` | run 合计 |
| `apps/desktop/src/components/chat/chat-pane.tsx` | 压缩说明条 |
| `apps/desktop/e2e/workbench.smoke.spec.ts` | 历史用量冒烟 |

---

### Task 1: Shared contract

**Files:**
- Modify: `packages/shared/src/events.ts`
- Modify: `packages/shared/src/api.ts`
- Modify: `packages/shared/src/index.ts`

**Produces:**
- `MessageUsage`
- `RunEvent` 增加 `usage` | `tool_progress` | `context_compacted`
- `ContinueWsRequest = { type: "continue"; sessionId: string }`
- `MessageDto.usage?`
- Trace span `usage?`

- [ ] Add the types and export them.
- [ ] Run: `pnpm --filter @agent2026/shared test` Expected: PASS

---

### Task 2: Project usage and map runtime events

**Files:**
- Modify: `packages/server/src/pi/project-message.ts`
- Modify: `packages/server/src/pi/project-message.test.ts`
- Modify: `packages/server/src/pi/map-agent-event.ts`
- Modify: `packages/server/src/pi/map-agent-event.test.ts`

**Produces:**
- `projectPiMessageRow` 为助手消息填 `usage`
- `mapAgentEvent`：assistant `message_end` → `usage`；`tool_execution_update` → `tool_progress`

- [ ] Write failing tests, run them, implement, re-run.
- [ ] Run: `pnpm --filter @agent2026/server test -- src/pi/project-message.test.ts src/pi/map-agent-event.test.ts`

---

### Task 3: Compaction sidecar and model context

**Files:**
- Create: `packages/server/src/pi/session-compact.ts`
- Create: `packages/server/src/pi/session-compact.test.ts`

**Produces:**
- `compactPath(root, sessionId)`
- `readCompactState` / `writeCompactState` / `deleteCompactState`
- `estimateContextTokens(messages, compact?)`
- `shouldCompact(...)`
- `buildModelMessages(rows, compact?, options?: { dropTrailingFailedAssistant?: boolean })`
- `compactIfNeeded(...)` 调用注入的 `summarize(text)`，失败抛错且不改 JSONL

一轮 = 一条 user 及其后直到下一条 user 之前的消息。保留最近 4 轮。

- [ ] TDD the estimator, keep-4-turns split, sidecar round-trip, corrupt file throw, delete missing file ok.

---

### Task 4: Run continue and compact-before-prompt

**Files:**
- Modify: `packages/server/src/pi/run-session.ts`
- Modify: `packages/server/src/pi/run-session.test.ts`
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `packages/server/src/routes/runs.test.ts`
- Modify: `packages/server/src/routes/sessions.ts`
- Modify: `packages/server/src/routes/sessions.test.ts`

**Produces:**
- `runPiSession` 接受 `mode?: "prompt" | "continue"`
- WS `continue`：最近 Trace 必须 error；忙碌拒绝；不 append user
- run/continue 前 `compactIfNeeded`，成功则发 `context_compacted`
- 删除会话删除旁路

- [ ] TDD server continue and compact cases with faux model.

---

### Task 5: Trace usage totals

**Files:**
- Modify: `packages/server/src/trace/run-trace-recorder.ts`
- Modify: `packages/server/src/trace/run-trace-recorder.test.ts`
- Modify: `packages/server/src/store/sqlite-trace-port.ts`
- Modify: `packages/shared/src/api.ts` span type if not done in Task 1

- [ ] On `usage` event, stash usage and write it when generation span ends.
- [ ] Project `usage` from span metadata.

---

### Task 6: Desktop projection and UI

**Files:**
- Modify desktop ws-client, apply-run-event, session-store, message-bubble, tool-card, composer, chat-pane, run-details, styles
- Add/adjust unit tests

- [ ] Parse and apply `usage` / `tool_progress` / `context_compacted`
- [ ] `sendContinue(sessionId)`
- [ ] Continue button only when last run ended in error and current status is not running
- [ ] Need last run status: use `run.status` after live error; after reload, `sessionRuns[0]?.status === "error"`

---

### Task 7: Smoke and full verification

- [ ] Add e2e that writes assistant usage into JSONL and asserts `data-message-usage`
- [ ] Run shared/server/desktop tests and `pnpm test:e2e`

---
