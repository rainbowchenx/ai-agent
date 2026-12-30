# agent2026

本地可插拔 Agent Runtime + Electron 工作台；学习笔记见 `docs/learning/`。

> [!IMPORTANT]
> **[重要 · 桌面 UI 革新方案、实测对照与八阶段计划](docs/ui-renewal/README.md)** · [离线交互原型](docs/ui-renewal/workbench.html)
>
> **[重要 · Pi Agent 客户端产品路线图与验收清单](docs/IMPORTANT-agent-client-roadmap.md)**
>
> 当前能力、差异化方向、发布阻塞项和开发顺序。

- 当前内核规格: `docs/superpowers/specs/2026-12-25-pi-agent-kernel-design.md`
- 原 Runtime 规格: `docs/superpowers/specs/2026-09-05-agent-runtime-design.md`（内核主路径已被 Pi 规格替代）
- P0 实现计划: `docs/superpowers/plans/2026-09-05-agent-runtime-p0.md`
- P0 验收: `docs/learning/P0-REVIEW.md`
- 当前调用链: `docs/learning/P6-PI-KERNEL.md`
- P0 调用链地图: `docs/learning/MAP.md`

旧版 Vue + FastAPI + LangChain 代码保留在分支 `legacy-vue-fastapi`。

---

## 前置条件

- Node.js 22.19+
- [pnpm](https://pnpm.io/) 9.x（仓库锁定 `pnpm@9.15.0`）

```bash
pnpm install
```

---

## 环境变量

复制根目录 `.env.example` 为 `.env`（或直接在 shell 中导出）：

| 变量 | 说明 |
|------|------|
| `OPENAI_API_KEY` | OpenAI 兼容 API 密钥（环境变量回退；设置页也可写入 Pi auth） |
| `OPENAI_BASE_URL` | 可选；默认配置见 `packages/shared` 的 `defaultAppConfig()`（通常含 `/v1`） |
| `PORT` | 可选；Server 端口，默认 `9800`（Windows 上 8741–8940 常被 Hyper-V 保留，勿占用） |

首次启动 Server 会在 `~/.agent2026/config.yaml` 写入默认配置（若不存在）。

- 会话：`~/.agent2026/pi-sessions/`（JSONL）
- 对话密钥：`~/.agent2026/pi/auth.json`
- 自定义模型目录：`~/.agent2026/pi/models.json`
- Trace 等仍用 SQLite：`~/.agent2026/data.sqlite`

**安全：** 勿提交 `.env` 或 `~/.agent2026/pi/auth.json`。

---

## 运行 P0（开发）

### 方式 A — 仅 Server（调试 API / WS）

```bash
pnpm dev:server
```

监听 `http://127.0.0.1:9800`。健康检查：

```bash
curl http://127.0.0.1:9800/health
```

### 方式 B — 仅桌面端（推荐）

```bash
pnpm dev:desktop
```

Electron 主进程会在 9800 无人监听时 **自动 spawn** 本机 Server；若已运行 `dev:server` 则 **复用** 已有进程。

### 方式 C — 双进程并行

```bash
pnpm dev:server    # 终端 1
pnpm dev:desktop   # 终端 2
```

### 测试

```bash
pnpm test                 # 全仓 Vitest
pnpm build                # turbo build（若各包已配置）
```

P0 真实 Key 冒烟（需根目录 `.env`）：

```bash
pnpm smoke:p0
```

Desktop live spawn 集成测（可选，较慢）：

```bash
pnpm --filter @agent2026/desktop exec vitest run --config vitest.live.config.ts
```

Electron 工作台冒烟（Playwright 启动真实窗口，覆盖 P6 清单：启动 Server、流式对话、`read_file`/路径逃逸、`ask_all` 允许与拒绝、停止、Trace，以及设置 / MCP / 记忆页）：

```bash
pnpm test:e2e
```

---

## 包结构

| 路径 | 职责 |
|------|------|
| `packages/shared` | Zod 配置、HTTP/WS 契约、`RunEvent` |
| `packages/core` | 权限门、ToolPort / TracePort 等类型；自研 ReAct Runner 已退出对话主路径 |
| `packages/providers` | 遗留 OpenAI 兼容 `ModelPort`；对话主路径已改走 `pi-ai` |
| `packages/server` | Fastify + Pi `Agent` + JSONL 会话 + SQLite Trace + WS |
| `apps/desktop` | Electron 工作台（HTTP/WS；不导入 Pi） |
| `packages/mcp` | OpenViking MCP Client（官方 SDK）→ 命名空间 ToolPort |
| `packages/openviking-runtime` | OpenViking Python 运行时 |
| `packages/sidecar-python` | P3 占位 |
