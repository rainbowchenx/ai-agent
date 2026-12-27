# Stop Continue and Manual Compact Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让工作台在用户停止后也能继续，并支持空闲时手动压缩上下文。

**Architecture:** 桌面继续只走 HTTP/WS。`continue` 允许最近一次 run 为 `error` 或 `stopped`；模型上下文去掉未完成尾巴，JSONL 保留全文。手动压缩走 `POST /sessions/:id/compact`，不新开 run，忽略 80% 阈值，仍保留最近 4 轮。

**Tech Stack:** TypeScript、Vitest、Fastify、`@earendil-works/pi-agent-core@1.11.0`、React 19、Playwright Electron。

## Global Constraints

- 桌面 Renderer 不得 import Pi；只走现有 HTTP/WS。
- 继续仅在最近一次 run 为 `error` 或 `stopped` 且会话空闲时可用；`completed` 不显示「继续」。
- 继续不新增用户消息。JSONL 与界面保留未完成助手和未配对工具；只从模型上下文去掉它们。
- 手动压缩不看 80%；用户轮次大于 4 且保留起点能前移才真正压缩；仍保留最近 4 轮。
- 自动压缩仍只在即将请求模型且估算达到窗口 80% 时触发。
- JSONL 不因压缩改写；`GET /sessions/:id` 仍返回全部历史。
- `tool_start` 只在权限允许后发出。
- 现有 `data-composer`、`data-composer-input`、`data-composer-send`、`data-stop-run`、`data-continue-run`、`data-message`、`data-tool-card`、`data-thinking-block`、`data-run-status`、`data-context-compacted` 不得改名或删除。
- 新增选择器固定为 `data-compact-context`。
- 压缩说明文案固定为「已压缩较早上下文，完整记录仍可回看」。
- 测试使用 faux / 临时目录，不打真实网。
- 用户未要求时不要 `git commit`。
- 不改布局、系统标题栏、玻璃视觉、MCP 工具命名、记忆写入白名单。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `packages/shared/src/api.ts` | `CompactSessionResponse` |
| `packages/shared/src/index.ts` | 导出新类型 |
| `packages/server/src/pi/sanitize-messages.ts` | 去掉未配对工具调用 |
| `packages/server/src/pi/session-compact.ts` | 继续尾巴裁剪、手动压缩 `compactNow` |
| `packages/server/src/routes/runs.ts` | stopped 后 continue；持久化保留未配对工具；模型上下文再去掉 |
| `packages/server/src/routes/sessions.ts` | `POST /sessions/:id/compact` |
| `packages/server/src/app.ts` | 给 sessions 路由注入 models / getConfig |
| `apps/desktop/src/lib/api.ts` | `compactSession` |
| `apps/desktop/src/lib/continue-run.ts` | stopped 后也可显示继续 |
| `apps/desktop/src/lib/compact-context.ts` | 是否显示压缩按钮 |
| `apps/desktop/src/stores/session-store.ts` | 继续条件、手动压缩 |
| `apps/desktop/src/components/chat/composer.tsx` | 压缩按钮 |
| `apps/desktop/e2e/helpers.ts` | 多轮 JSONL 夹具 |
| `apps/desktop/e2e/workbench.smoke.spec.ts` | 压缩按钮冒烟 |

---

### Task 1: Shared compact contract

**Files:**
- Modify: `packages/shared/src/api.ts`
- Modify: `packages/shared/src/index.ts`

**Produces:**
- `CompactSessionResponse = { compacted: boolean; message?: string }`

- [ ] Add and export the type.

---

### Task 2: Continue tail and manual compact helpers

**Files:**
- Modify: `packages/server/src/pi/session-compact.ts`
- Modify: `packages/server/src/pi/session-compact.test.ts`

**Produces:**
- `dropUnpairedToolCalls` used by model-context builders
- `trimContinueTail(messages, latest: "error" | "stopped")`
- `buildModelMessages(..., { dropContinueTail?: "error" | "stopped"; dropUnpairedTools?: boolean })`
- `compactNow({ rootDir, sessionId, rows, summarize })` 忽略 80%，无可滑出内容时 `compacted: false`

- [ ] TDD: stopped 末尾助手与未配对工具只从模型上下文去掉；`compactNow` 在 5 轮、低 token 时仍压缩；已压到当前 4 轮时返回 false。

---

### Task 3: Persist unfinished tools and continue after stop

**Files:**
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `packages/server/src/routes/runs.test.ts`

**Produces:**
- 停止后 JSONL 保留未配对工具调用和未完成助手
- 发给模型的上下文去掉未配对工具
- `continue` 在最近 Trace 为 `error` 或 `stopped` 时允许
- `completed` 后继续仍拒绝

- [ ] 把「rejects continue after a stopped run」改为 stopped 后可继续且不新增 user
- [ ] 把 stop-during-tools 的 GET 断言改为 JSONL 仍含未配对 toolCalls
- [ ] TDD 后实现

---

### Task 4: HTTP compact route

**Files:**
- Modify: `packages/server/src/routes/sessions.ts`
- Modify: `packages/server/src/routes/sessions.test.ts`
- Modify: `packages/server/src/app.ts`
- Modify: `packages/server/src/routes/runs.test.ts` 如需覆盖手动压缩

**Produces:**
- `POST /sessions/:id/compact` → `{ compacted, message? }`
- 忙碌 409；非法 id 400；不存在 404
- 摘要走当前模型 `completeText`
- 成功不改 JSONL

- [ ] TDD compact route with faux complete / injected summarize if sessions tests stay Fastify-only；需要模型时用现有 app 夹具。

---

### Task 5: Desktop continue and compact UI

**Files:**
- Create: `apps/desktop/src/lib/compact-context.ts`
- Create: `apps/desktop/src/lib/compact-context.test.ts`
- Modify: `apps/desktop/src/lib/continue-run.ts`
- Modify: `apps/desktop/src/lib/continue-run.test.ts`
- Modify: `apps/desktop/src/lib/api.ts`
- Modify: `apps/desktop/src/stores/session-store.ts`
- Modify: `apps/desktop/src/stores/session-store.test.ts`
- Modify: `apps/desktop/src/components/chat/composer.tsx`
- Modify: `apps/desktop/src/components/chat/composer.test.ts`

**Produces:**
- `canShowContinue` 在 `stopped` 后为 true
- `canShowCompact`：空闲且用户消息 > 4，且未被 `compacted: false` 锁住
- `compactCurrentSession()` 成功插入 compact 说明条，不清空草稿

- [ ] TDD helpers and store，再改 composer

---

### Task 6: Smoke and full verification

**Files:**
- Modify: `apps/desktop/e2e/helpers.ts`
- Modify: `apps/desktop/e2e/workbench.smoke.spec.ts`

- [ ] 夹具写入 5 轮用户消息后断言 `data-compact-context` 可见
- [ ] 完成对话后 `data-continue-run` 仍为 0
- [ ] Run server/desktop tests and `pnpm test:e2e`
