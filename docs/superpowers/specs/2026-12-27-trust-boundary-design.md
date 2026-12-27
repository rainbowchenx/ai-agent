# 服务身份、工作区绑定与分级授权 — 设计规格

**日期：** 2026-12-27  
**状态：** 已审阅，可实施  
**关联：** `docs/IMPORTANT-agent-client-roadmap.md` 第一批第二项 B01–B03

**范围说明：** 桌面继续只通过 HTTP/WS 连接 Server。本轮给本地服务加上实例身份，让会话绑定可信工作区，并把默认权限改成分级授权。  
**不做：** B04 资源限额细项、B05 凭据库迁移、B06 不可信内容全面审计、改布局和玻璃视觉。

---

## 1. 目标

1. 主进程生成实例身份。HTTP 和 WS 共用校验。未授权请求不能读会话、改配置、响应权限或启动运行。
2. 端口上若是陌生进程，桌面不误连。CORS 只放行桌面来源。限制请求体大小。IPC 只接受本窗口。
3. 用户选择并确认工作区后，会话绑定该目录。服务端校验真实路径。旧会话未绑定或目录失效时要求重新选择。
4. 默认只自动允许工作区内的低风险读取。联网、MCP 和未知工具要确认。授权绑定目标；目录、域名、方法或 MCP 配置变化后旧授权失效。拒绝和超时不执行。

---

## 2. 契约

### 2.1 实例身份

- 环境变量 `AGENT2026_INSTANCE_TOKEN`、`AGENT2026_INSTANCE_ID`。未设置时保持测试与独立 Server 的开放行为。
- `GET /health` 可匿名访问，返回 `instanceId`。
- 其余 HTTP 需要 `Authorization: Bearer <token>`。
- WS 使用 `/ws?token=<token>`。
- 允许来源：`http://localhost:5173`、`http://127.0.0.1:5173`、无 Origin、`file://`。
- Fastify `bodyLimit` 与现有 WS `maxPayload` 对齐为 24MB。

### 2.2 工作区

- `GET /workspace` 返回当前信任目录与是否要求绑定。
- `POST /workspace/trust` `{ path }` 信任并记下真实路径。
- `POST /workspace/unbind` 解除信任。
- `POST /sessions/:id/workspace` `{ path }` 把会话绑到已信任目录。
- 会话摘要增加 `workspaceRoot`、`workspaceBound`。
- 读文件在 `realpath` 后必须仍位于工作区内；拒绝 `.env`、凭据和常见密钥文件。

### 2.3 分级授权

- `default`：仅 `read_file` 自动允许；`http_fetch`、MCP、未知工具走确认。
- `ask_all` / `allowlist` 保持原语义。
- 本会话允许按授权指纹记忆，不只按工具名。
- 权限等待 60 秒超时，视为拒绝。
- 权限卡展示目标、参数摘要、影响和有效期。保留现有 `data-permission-*` 选择器。

---

## 3. 桌面

- 主进程把 token 与 instanceId 写入 userData，启动 Server 时注入环境变量。
- 仅当 `/health.instanceId` 与本实例一致时才复用端口；冲突则换端口。
- Renderer 通过 IPC 取 `{ baseUrl, token }`，请求带上 Bearer。
- 设置页增加工作区选择、信任确认和解绑。未绑定会话在工作台提示选择目录。

---

## 4. 测试

- 无 token 的会话/配置/权限请求返回 401。
- 错误 instanceId 不会被桌面复用。
- 未信任工作区不能跑工具。符号链接或目录联接逃逸被拒绝。
- 默认模式 `read_file` 仍可直接执行；`http_fetch` 与 MCP 先出权限卡。
- 现有单测与 Electron 冒烟在补上授权和工作区确认后继续通过。
