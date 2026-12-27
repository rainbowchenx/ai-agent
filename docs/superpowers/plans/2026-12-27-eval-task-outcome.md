# Eval Baseline and Task Outcome Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 分开运行结束与任务判定，并落下 A02 首批预算耗尽与缺件回归。

**Architecture:** `run_end.reason` 保持三值。Server 根据轮次、工具拒绝、失败和缺件计算 `detail` 与 `taskOutcome`。蒸馏只在任务达成时入队。桌面显示任务结果，不改布局。

**Tech Stack:** TypeScript、Vitest、Fastify WebSocket、React 19、Playwright Electron。

## Global Constraints

- 桌面 Renderer 不得 import Pi；只走现有 HTTP/WS。
- `run_end.reason` 仍为 `completed` | `stopped` | `error`。
- 新增 `detail` 与 `taskOutcome`；旧事件缺字段仍可解析。
- 仅 `completed` + `achieved` 触发记忆蒸馏。
- 保留 `data-run-status`；新增 `data-task-outcome`。
- 测试使用 faux / 临时目录，不打真实网。
- 用户未要求时不要 `git commit`。
- 不改布局、系统标题栏、玻璃视觉。

---

### Task 1: Shared contract

**Files:**
- Modify: `packages/shared/src/events.ts`
- Modify: `packages/shared/src/index.ts`

**Produces:** `RunEndDetail`、`TaskOutcome`，`run_end` 可选新字段。

---

### Task 2: Classify task outcome

**Files:**
- Create: `packages/server/src/pi/task-outcome.ts`
- Create: `packages/server/src/pi/task-outcome.test.ts`
- Modify: `packages/server/src/pi/run-session.ts`
- Modify: `packages/server/src/pi/run-session.test.ts`
- Modify: `packages/server/src/pi/permission-hook.ts`

**Produces:** `classifyTaskOutcome(...)`；`runPiSession` 发出带判定的 `run_end`。

---

### Task 3: Distill gate and route coverage

**Files:**
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `packages/server/src/routes/runs.test.ts`
- Modify: `packages/server/src/routes/runs-distill.test.ts`

---

### Task 4: Desktop projection

**Files:**
- Modify: `apps/desktop/src/lib/apply-run-event.ts`
- Modify: `apps/desktop/src/lib/apply-run-event.test.ts`
- Modify: `apps/desktop/src/components/chat/run-details.tsx`
- Modify: `apps/desktop/src/components/chat/run-details.test.ts`
- Modify: `apps/desktop/src/components/chat/chat-pane.tsx`

---

### Task 5: A02 fixtures and verification

**Files:**
- Create: `docs/eval/README.md`
- Create: `docs/eval/cases/*.json`
- Create: `packages/server/src/eval/a02-regression.test.ts`

- [x] Run server/desktop tests and `pnpm test:e2e`
