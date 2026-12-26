# P6 — Pi 内核替换

**日期：** 2026-12-25  
**规格：** `docs/superpowers/specs/2026-12-25-pi-agent-kernel-design.md`  
**计划：** `docs/superpowers/plans/2026-12-25-pi-agent-kernel.md`  
**前置：** P0 HTTP/WS 契约 · P2 MCP · P5 记忆浏览器

## 带走

1. **换循环**  
   Server 主路径用 `@earendil-works/pi-agent-core` 的 `Agent`。自研 `Runner` 与 `packages/providers` 的 `ModelPort` 退出对话主路径（包可暂留，待后续删除）。

2. **换模型与凭证**  
   流式调用走 `pi-ai` `Models`。对话密钥写在 `~/.agent2026/pi/auth.json`，自定义模型目录在 `~/.agent2026/pi/models.json`。不读写 CLI 的 `~/.pi`。

3. **换会话存储**  
   新对话写入 `~/.agent2026/pi-sessions/` 的 JSONL。启动时把旧 SQLite 会话导入 JSONL；迁移失败则会话 list/create 报错，不混用两套存储。Trace 仍用 SQLite。

4. **契约保持**  
   Desktop 仍只走 HTTP/WS；`RunEvent` 联合类型不变。权限模式仍是 `default` | `ask_all` | `allowlist`。`tool_start` 只在权限允许之后发出。

5. **工具边界**  
   内置工具仍只有 `read_file` 与 `http_fetch`。通用 MCP 工具名保持 `{server}__{tool}`。Agent 对话工具只装配内置工具与用户 MCP；即使配置里仍挂着 `openviking`，也不会把 `openviking__*` 交给对话循环。OpenViking 继续走现有 supervisor + `packages/mcp`，只服务记忆门面（蒸馏、召回、浏览器）；这些门面绕过 PermissionBroker。

```text
Desktop WS { type: "run", sessionId, content }
    → packages/server/src/routes/runs.ts  startRun
        → runPiSession
            → Agent.prompt
            → mapAgentEvent  (Pi AgentEvent → shared RunEvent)
        → WS 下行 RunEvent
Desktop  ws-client → apply-run-event
```

权限挂钩在 `beforeToolCall`：先 `permission_request`，允许后才 `tool_start`。`mapAgentEvent` 忽略 Pi 的 `tool_execution_start`，避免在授权前出工具卡。对话循环显式使用 `toolExecution: "sequential"`，同一轮多个工具按「确认 → 执行 → 再确认」推进。工作区根优先 `WORKSPACE_ROOT`，否则从当前目录向上找 `pnpm-workspace.yaml`，避免 `pnpm dev:server` 把 cwd 落到 `packages/server`。通用 HTTP MCP 只接 Streamable HTTP。

## 手工冒烟

- [ ] Node 22.19+ 下 `pnpm dev:desktop` 能拉起 Server
- [ ] 新建会话并流式对话
- [ ] `read_file` 工具卡出现且路径逃逸被拒绝
- [ ] `ask_all` 允许与拒绝各一次
- [ ] 停止进行中的 run
- [ ] Trace 面板能回看刚才的 run

## 参考

| 资源 | 用途 |
|------|------|
| 规格 | `2026-12-25-pi-agent-kernel-design.md` |
| 原内核规格 | `2026-09-05-agent-runtime-design.md`（内核主路径已被本规格替代） |
| P0 调用链 | `MAP.md`（历史；当前主路径见上文） |
