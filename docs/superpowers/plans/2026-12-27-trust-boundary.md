# Trust Boundary Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给本地客户端加上实例身份、工作区绑定和分级授权。

**Architecture:** Server 在设置实例 token 后校验 HTTP/WS。会话绑定已信任工作区，读文件按真实路径校验。默认权限只自动放行工作区内读取。桌面主进程持有 token，Renderer 经 IPC 取用。

**Tech Stack:** TypeScript、Fastify、Electron IPC、Vitest、Playwright。

## Global Constraints

- 桌面 Renderer 不得 import Pi。
- 未设置实例 token 时，现有单测保持可跑。
- 保留 `data-permission-*` 与现有冒烟选择器。
- 不改布局、系统标题栏、玻璃视觉。
- 用户未要求时不要 `git commit`。

---

### Task 1: Instance auth

- Create: `packages/server/src/auth/instance-auth.ts`
- Modify: `packages/server/src/app.ts`, `routes/health.ts`, `index.ts`
- Modify: desktop server-manager, preload, IPC, api client, ws client

### Task 2: Workspace bind

- Create: workspace trust store and `/workspace` routes
- Modify: session JSONL header, session APIs, run assemble path, `read_file`
- Desktop: directory picker, settings, unbound prompt

### Task 3: Graded permissions

- Modify: `permission-gate.ts`, broker, permission hook, permission card
- Default mode asks for network and MCP
- Update e2e helpers for token, workspace trust, and fetch/MCP allow

### Task 4: Verification

- [ ] `pnpm test` and `pnpm test:e2e`
