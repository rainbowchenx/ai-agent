# Pi 模型能力与工具耗时 Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax.

**Goal:** 工作台按当前模型能力约束思考和附图并显示上下文窗口；工具卡展示内核耗时，历史可恢复。

**Architecture:** Server `GET /models` 从运行时目录投影能力。`tool_end` 与会话工具消息带上 Pi `durationMs`。Desktop 只消费 HTTP/WS。

**Tech Stack:** Fastify、Pi Agent 1.11、现有 React 工作台、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-29-pi-model-caps-tool-duration-design.md`

---

## File map

- Modify: `packages/shared/src/api.ts`, `events.ts`, `index.ts`
- Create: `packages/server/src/pi/model-capabilities.ts` + test
- Create: `packages/server/src/routes/models.ts` + test
- Modify: `packages/server/src/app.ts`, `map-agent-event.ts` + test, `project-message.ts` + test, `runs.ts`, `run-session.ts` + tests
- Modify: desktop `api.ts`, `ws-client.ts`, `apply-run-event.ts` + tests, `session-store.ts` + tests, `workbench.tsx`, `composer.tsx`, `tool-card.tsx`, `thinking-level-slider.tsx`, `settings-page.tsx`, `styles.css`, smoke

---

### Task 1: 共享契约与模型能力投影

- [ ] `ModelCapability` / `ListModelsResponse`；`tool_end.durationMs`；工具 `MessageDto` 字段
- [ ] `projectModelCapability(model)` 使用 `getSupportedThinkingLevels`

### Task 2: GET /models 与思考档位校验

- [ ] 注册路由，按 config 列出的模型返回能力
- [ ] run / run-session 用可用档位校验思考强度

### Task 3: 工具耗时事件与历史投影

- [ ] `mapAgentEvent` 传递 `durationMs`
- [ ] `projectPiMessageRow` 投影 toolResult 的 `toolCallId` / `toolName` / `durationMs`

### Task 4: 桌面能力约束

- [ ] 拉取 `/models`，切换模型后 clamp 思考强度
- [ ] 禁用不受支持的思考和附图；已附图阻止发送
- [ ] 显示上下文窗口

### Task 5: 工具卡耗时

- [ ] 运行事件和历史投影写入 `durationMs`
- [ ] 工具卡显示格式化耗时

### Task 6: 验证

- [ ] server / desktop 单测
- [ ] 相关冒烟
- [ ] 提交、PR；审核通过后合入
