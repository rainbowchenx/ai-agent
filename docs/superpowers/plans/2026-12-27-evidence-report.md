# Evidence Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 跑通工作区内只读双文档样例：能发现文件、点回原文、看到结构化报告。

**Architecture:** Server 提供受限只读工具并产出证据。会话接口汇总证据和报告。桌面只渲染校验后的引用和预览。

**Tech Stack:** TypeScript、Fastify、Electron IPC、Vitest、Playwright。

## Global Constraints

- 桌面 Renderer 不得 import Pi。
- 保留现有 `data-*` 冒烟选择器。
- 不改布局、系统标题栏、玻璃视觉。
- 用户未要求时不要 `git commit`。

---

### Task 1: Read-only discovery tools

- Modify: `packages/shared/src/config.ts`, `packages/server/src/pi/builtin-tools.ts`
- Create: `packages/server/src/workspace/workspace-files.ts`
- Default allow `list_dir` / `search_text` / `read_file`

### Task 2: Evidence and preview

- Create: shared evidence types, parse helpers, session preview route
- `GET /sessions/:id` returns reconstructed evidence

### Task 3: Structured report

- Parse fenced `diff-report` JSON
- Keep valid items when the payload is partial or malformed

### Task 4: Desktop

- File picker, report card, citation preview
- Settings toggles for the new tools

### Task 5: Verification

- [ ] `pnpm test` and `pnpm test:e2e`
