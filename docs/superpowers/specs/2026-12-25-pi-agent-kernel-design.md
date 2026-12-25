# 以 Pi 替换 Agent 内核 — 设计规格

**日期：** 2026-12-25  
**状态：** 已确认  
**关联：**  
- `2026-09-05-agent-runtime-design.md`（原自研 Runner / Port 架构；本规格替换其内核主路径）  
- `2026-09-26-mcp-toolport-design.md`（通用 MCP；本规格改为 Pi MCP 接入）  
- `2026-09-26-openviking-mcp-design.md`（OV 仍由 Server 挂载）  
- `2026-09-27-memory-distill-design.md` / `2026-09-27-memory-recall-design.md` / `2026-09-27-memory-browser-design.md`（记忆门面保持，模型调用改走 pi-ai）  
- `2026-09-20-ask-all-permission-design.md`（权限确认卡保持，挂钩改为 Pi `beforeToolCall`）

**范围说明：** 将 agent2026 的运行内核换成 [Pi](https://pi.dev/)（`earendil-works/pi`）：循环用 `@earendil-works/pi-agent-core`，模型与凭证用 `@earendil-works/pi-ai` 原生存储，会话用 Pi JSONL。Electron 工作台与 Fastify HTTP/WS 契约尽量保持。通用 MCP 改走 Pi MCP；OpenViking 记忆仍由现有 Server 挂载。  
**不做：** 改成 Pi TUI/CLI；默认启用 Pi 的 `bash`/`edit`/`write`；整包替换为 `pi-coding-agent` 产品层；把 OpenViking 改挂到 Pi 通用 MCP。

---

## 1. 目标与非目标

### 1.1 目标

1. **换循环：** Server 用 Pi `Agent` 跑对话与工具循环，自研 `Runner` 退出主路径。  
2. **换模型层：** 流式调用与模型目录走 `pi-ai`；密钥与模型配置使用 Pi 原生 auth / models 存储。  
3. **换会话存储：** 新对话写入 `~/.agent2026/pi-sessions/` 的 JSONL；会话列表与续聊以 JSONL 为准。  
4. **保住工作台：** Desktop 继续经现有 HTTP/WS 工作；`RunEvent`、停止、权限确认卡、Trace 面板协议保持。  
5. **保住记忆：** distill / recall / 浏览器仍走现有 OpenViking supervisor 与 OV MCP 白名单。  
6. **一次迁移：** 启动时把旧 SQLite 会话导入 JSONL；旧 Provider 凭证导入 Pi auth/models。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 采用 Pi TUI / CLI / RPC 作为产品壳 | 已有 Electron 工作台 |
| 默认打开 bash / edit / write | 当前产品不是编程 Agent；避免扩大工具面 |
| 引入 `pi-coding-agent` 的 skills / TUI / 默认资源发现作为主路径 | 用户选择只换内核循环；会话由 Server 以 JSONL 保存 Pi 消息 |
| OpenViking 改挂 Pi 通用 MCP | 记忆门面、白名单、设置已稳定 |
| MemoryPort / A2A / Python Sidecar / Hooks 总线 | 原路线图后置项，本轮不捆绑 |
| 与 CLI 共用 `~/.pi` 会话目录 | 避免和本机 Pi CLI 会话互相污染 |
| CI 真实 API Key 或真实 OpenViking | 与现有测试策略一致 |

### 1.3 成功判据（一句话）

在 Node.js 22.19+ 上启动现有桌面工作台后：能新建会话、流式对话、调用内置工具、完成 `ask_all` 确认、停止 run、回看 Trace；通用 MCP 工具可用；OpenViking 记忆读写与浏览器仍可用；旧 SQLite 会话迁移后能在列表中打开。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| Pi 发行版 | `earendil-works/pi`（pi.dev），不是其他同名项目 |
| 内核包 | `@earendil-works/pi-agent-core` + `@earendil-works/pi-ai` |
| 会话 | Pi JSONL 落盘。`pi-agent-core@1.11.0` 已移除 `JsonlSessionRepo`/`AgentHarness`；本轮用 Server 自管 JSONL，正文存 Pi `AgentMessage`，循环仍用 `Agent`。不采用实验性 `pi-durable`，不强制依赖 `pi-coding-agent` |
| 模型与凭证 | Pi 原生 `auth.json` / `models.json`（或该版本等价路径）；设置页改为读写这套配置 |
| 工作台契约 | 保留 Fastify HTTP/WS 与现有 `RunEvent` |
| Trace | 继续 SQLite traces/spans |
| 旧会话 | 一次性 SQLite → JSONL 迁移 |
| 通用 MCP | Pi MCP（`@earendil-works/pi-mcp` 或该版本官方等价封装） |
| OpenViking | 继续现有 supervisor + `packages/mcp` 挂载，仅服务记忆门面 |
| 权限 | 保留 `default` / `ask_all` / `allowlist`，接到 Pi `beforeToolCall` |
| 实施节奏 | 一次替换（内核、模型、会话、MCP、设置、迁移同一轮） |
| 代码策略 | 重写 Server 装配层；`packages/core` Runner 与 `packages/providers` 退出主路径 |
| Node | **22.19+**（Pi 当前要求） |

短期内会并存两套 MCP 客户端：Pi MCP 服务用户配置的通用 server；现有 supervisor 只服务 OpenViking。

---

## 3. 架构

```text
apps/desktop (Electron 工作台)
    │ 现有 HTTP REST + WS /ws   RunEvent / permission_request
packages/server
    ├─ 会话 API  → JSONL 会话库 (~/.agent2026/pi-sessions/)
    ├─ 运行装配  → Pi Agent + pi-ai Models
    ├─ 事件映射  → Pi events → shared RunEvent
    ├─ 权限      → beforeToolCall → PermissionBroker
    ├─ 工具      → 内置 AgentTool + Pi MCP AgentTool
    ├─ 记忆      → 现有 OV supervisor / distill / recall / browser
    └─ Trace     → SQLite traces/spans
```

原则：

- Agent 只跑在 Server 进程；Renderer 不直接 import Pi。  
- JSONL 是模型上下文与会话正文的权威来源。  
- SQLite 本轮只承担 Trace（及迁移标记/备份），不再作为新对话的写入库。  
- `~/.agent2026/config.yaml` 继续保存 systemPrompt、权限、MCP 列表、OpenViking、`autoDistill` / `autoRecall`。当前模型改为 Pi 的 provider/model 标识。

### 3.1 一次 run

1. Desktop `POST /sessions` 创建 JSONL 会话，再经 WS 发送 `{ type:"run", sessionId, content }`。  
2. Server 打开对应 JSONL 会话，必要时把 auto-recall 块拼进本轮 system。  
3. Harness 调用 pi-ai 流式模型。  
4. 工具调用先经 `beforeToolCall` 做权限判定；拒绝则写回工具失败结果，不执行。  
5. 允许的调用执行内置工具或 Pi MCP 工具。  
6. Pi 事件映射为现有 `RunEvent` 推给 Desktop，同时写入 Trace。  
7. run 结束：JSONL 已追加本轮消息；`run_end`；若门控满足则 `MemoryConsolidator.enqueue`。

停止：`POST /runs/:runId/stop` abort 当前 harness/agent；映射为 `run_end.reason = "stopped"`。权限等待与 stop 的竞态保持现有语义：用户停止不得卡在确认卡上。

### 3.2 包职责（替换后）

| 路径 | 替换后职责 |
|------|------------|
| `packages/server` | 装配 Pi、会话/设置/MCP/记忆/Trace、事件映射、迁移 |
| `packages/shared` | 继续作为 Desktop/Server 契约；会话 DTO 由 JSONL 元数据投影 |
| `packages/mcp` | 仅保留给 OpenViking 挂载（及测试）；通用 MCP 主路径不再经过它 |
| `packages/core` | 主路径不再使用 Runner / ModelPort；无引用后删除或收缩为迁移期残留 |
| `packages/providers` | 退出主路径；consolidator 改调 pi-ai |
| `apps/desktop` | 会话与对话协议尽量不变；设置「模型与 Provider」改为 Pi 配置 |

---

## 4. 存储与迁移

### 4.1 会话 JSONL

- 根目录：`~/.agent2026/pi-sessions/`。  
- Server 自管 JSONL：创建、打开、列出；每会话一个 `{sessionId}.jsonl`。  
- `GET /sessions`、`POST /sessions`、`GET /sessions/:id` 保持现有路径；Server 把 JSONL 元数据与当前分支消息投影为现有 DTO。  
- 会话标题：首条用户消息截断，规则与现在一致。  
- Desktop 不直接读 JSONL 文件。

### 4.2 SQLite → JSONL

Server 启动时若尚未完成迁移：

1. 读取 `~/.agent2026/data.sqlite` 中的会话与消息。  
2. 按原 `sessionId` 创建 JSONL 会话，按时间顺序追加 user / assistant / tool 记录。工具消息需转成 Pi 的 `toolResult` 形状。  
3. 为每条已迁移会话写下持久标记（独立 migration 记录，不依赖“JSONL 文件是否存在”这种模糊判断）。  
4. 全部成功后将会话库标为 migrated。此后新对话只写 JSONL。  
5. SQLite 的 sessions/messages 表不再写入，文件保留作备份。工作台列表只展示 JSONL。

失败策略：迁移未完成时，会话列表与新建会话返回明确错误，禁止一半 SQLite、一半 JSONL 对外服务。Trace 表不参与这次迁移。

已在 JSONL 中存在且带迁移标记的 sessionId 跳过，保证可重入。

### 4.3 Trace

- 继续使用 SQLite `traces` / `spans`。  
- `sessionId` / `runId` 与 JSONL 会话、WS run 对齐。  
- `GET /sessions/:id/runs`、`GET /runs/:runId/trace` 不变。  
- Trace 记录器改为消费映射后的运行事件（或等价的 Pi 事件订阅），不再依赖自研 `RunnerEvent`。

---

## 5. 模型、凭证与设置

### 5.1 运行时

- Server 创建 pi-ai `ModelRuntime`（或该版本等价 API）。  
- Auth / models 文件放在 `~/.agent2026/pi/`（`auth.json`、`models.json`），不默认读写用户 CLI 的 `~/.pi/agent`。  
- 当前模型来自 `config.yaml` 的 Pi 模型标识；设置页可切换。

### 5.2 设置页

「模型与 Provider」改为：

- 列出 Pi 已配置的 provider / model。  
- 添加或更新 OpenAI 兼容、Anthropic 等 Pi 支持的厂商。  
- 密钥只写不读；保存后写入 Pi auth 存储。  
- 顶栏切模型改为选择 Pi model id。

MCP、权限、长期记忆、外观等分区的信息架构保持；MCP 后端改为 Pi MCP 状态，但 Desktop 仍走现有 `/config`、`/mcp/status`、`/mcp/:name/refresh` 门面。

### 5.3 旧配置导入

首次启动若发现旧 `config.yaml` providers 与 `credentials.yaml`：

1. 将可识别的 OpenAI 兼容 / Anthropic 条目写入 Pi models。  
2. 将已存密钥写入 Pi auth。  
3. 把 `agents.default.model` 映射为 Pi 模型标识。  
4. 写下导入完成标记。导入完成后，运行时不再从 `credentials.yaml` 取对话模型密钥。

OpenViking embedding 密钥仍按现有 OV 配置路径处理，不并进对话模型的 Pi auth，除非该密钥本来就只服务于对话 Provider。

无法映射的自定义字段记日志并跳过，不阻断启动；但若当前选中模型没有可用凭证，对话 run 返回明确错误。

### 5.4 记忆蒸馏用模

`MemoryConsolidator` 不再接收 `ModelPort`。蒸馏调用与主对话同一套 pi-ai runtime 与当前（或配置指定的）模型。门控、校验、OV 白名单写入保持现规格。

---

## 6. 工具、MCP、记忆、权限

### 6.1 内置工具

继续只注册 `read_file`、`http_fetch`。实现从现有 builtin 迁到 Pi `AgentTool`：

- `read_file` 仍限制在 workspace root 内，拒绝路径逃逸。  
- `http_fetch` 保持现有 URL/方法约束。  
- 参数 schema 使用 Pi 要求的 object schema。

### 6.2 通用 MCP

- 用户在设置中配置的 stdio / HTTP MCP 由 Pi MCP 连接。  
- 发现的工具注册进当前 Agent 的工具表。  
- 工具名保持 `{server}__{tool}`。若 Pi MCP 默认清洗规则与此冲突，Server 做稳定映射，保证权限白名单、Trace、历史工具卡仍能对上旧名字。  
- 启用/禁用、刷新工具列表、失败降级（MCP 全挂时仍允许仅内置工具对话）保持现行为。  
- 进程退出时关闭 Pi MCP 连接，避免残留子进程。

### 6.3 OpenViking

- supervisor、独立 embedding、`needs_config`、status/retry 路由保持。  
- OV 继续作为名为 `openviking` 的 MCP server，由现有 supervisor 挂载。  
- distill 写入、recall 检索、记忆浏览器白名单保持。  
- 这些系统门面调用继续绕过用户 PermissionBroker。  
- 自动召回仍注入本轮 system 尾部，不写入会话存储。  
- 已知限制维持：浏览器 forget 后不清 recall 会话缓存。

### 6.4 权限

`beforeToolCall` 调用现有 `evaluatePermission` / `PermissionBroker`：

| 模式 | 行为 |
|------|------|
| `default` | 与现在一致：自动放行（细粒度写/网络/MCP 区分仍后置） |
| `ask_all` | 向 Desktop 发 `permission_request`，等待允许/拒绝/会话豁免 |
| `allowlist` | 仅名单内工具名可执行 |

拒绝时工具不执行，循环收到失败的 tool result。OV 记忆门面不走此钩子。

---

## 7. 事件映射

| Pi 侧 | 现有 `RunEvent` |
|-------|-----------------|
| 一轮开始 | `run_start`（Server 生成/沿用 runId、sessionId、traceId） |
| assistant 文本增量 | `message_delta` |
| 工具开始执行 | `tool_start` |
| 工具结束 | `tool_end`（含 isError） |
| 权限需要确认 | `permission_request` |
| 模型或运行失败 | `error` |
| 正常结束 / abort / 失败收尾 | `run_end`：`completed` \| `stopped` \| `error` |

Desktop 的 `apply-run-event`、工具卡、权限卡、Trace 时间线继续消费 `RunEvent`。若 Pi 还有 compaction、retry、queue 事件，本轮不新增 Desktop 事件类型；必要时只打 Server 日志。

`maxTurns` / `maxToolCalls`：若 Pi harness 无一一对应配置，Server 用 `shouldStopAfterTurn` 或等价钩子实现现有上限，超限结束 run 并给出可观察原因。

---

## 8. 错误处理

| 情况 | 行为 |
|------|------|
| 未配置模型或密钥 | run 失败，`error` + `run_end.reason=error`，工作台可展示 |
| JSONL 损坏或无法打开 | 该会话 API 返回错误；不静默改回 SQLite |
| 迁移失败 | 启动后会话接口失败，日志写明原因；修复后可重入迁移 |
| 通用 MCP 单个失败 | 该 server 标 error，其余工具与内置工具仍可用 |
| OV 未就绪 | 对话可用；记忆设置/浏览器走现有空态 |
| 用户停止 | abort，未完成工具按现有停止语义收尾 |
| Pi 包版本 API 漂移 | 锁定具体版本；升级另开变更 |

---

## 9. 测试与验收

### 9.1 自动化

- 注入假 pi-ai / 假工具，不打真实网。  
- 覆盖：文本 run、工具 run、权限拒绝、`ask_all` 允许、stop、JSONL 续聊、SQLite 迁移可重入、旧凭证导入、MCP 工具名映射、OV 门面仍绕过权限、Trace 落库。  
- Desktop 现有 WS / apply-run-event / Trace 单测在契约不变的前提下应继续通过。  
- `pnpm test` 全绿作为合入门槛。

### 9.2 手工验收

- [ ] Node 22.19+ 下 `pnpm dev:desktop` 能拉起 Server  
- [ ] 新建会话并流式对话  
- [ ] `read_file` 工具卡出现且路径逃逸被拒绝  
- [ ] `ask_all` 允许与拒绝各一次  
- [ ] 停止进行中的 run  
- [ ] Trace 面板能回看刚才的 run  
- [ ] 配置一个通用 MCP 并调用其工具  
- [ ] OV ready 时 distill / recall / 记忆浏览器仍可用  
- [ ] 带旧 SQLite 数据的环境启动后，旧会话出现在列表且能打开续聊  
- [ ] 设置页能保存模型与密钥，重启后仍生效  

---

## 10. 文档与环境

- README：Node 版本改为 22.19+；包表改为 Pi 内核；删除「Desktop 占位」等过期描述中与本次相关的部分。  
- `docs/learning/` 增补一篇内核替换短记：调用链从 WS run 到 Pi harness 再到 `RunEvent`。  
- 原 `2026-09-05-agent-runtime-design.md` 状态行注明：内核主路径已由本规格替代。

---

## 11. 风险

| 风险 | 缓解 |
|------|------|
| Pi JSONL / harness API 仍在快进 | 锁定 npm 版本；会话只通过 Repo API，不手写未文档化字段 |
| 两套 MCP 客户端增加复杂度 | OV 白名单与通用 MCP 工具表隔离；设置页仍一个 MCP 分区，OV 继续走长期记忆分区 |
| 一次替换回归面大 | 以现有 HTTP/WS 契约和 `pnpm test` 为护栏；手工清单覆盖工作台主路径 |
| 旧消息到 Pi `toolResult` 映射不完整 | 迁移单测用真实 SQLite 夹具；无法映射的工具消息写成失败 tool result 并保留原文 |
| Node 版本升高 | README 与启动检查明确拒绝旧 Node |

---

## 12. 下一步

实现计划：`docs/superpowers/plans/2026-12-25-pi-agent-kernel.md`。
