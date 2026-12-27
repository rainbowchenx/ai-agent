# 会话重命名与删除 — 设计规格

**日期：** 2026-12-27  
**状态：** 已审阅，可实施  
**关联：**  
- `2026-12-25-pi-agent-kernel-design.md`（会话以 JSONL 为准；Desktop 只走 HTTP/WS）  
- `2026-12-27-pi-loop-capabilities-design.md`（对话循环已暴露；当时明确不做会话重命名 / 删除 / 分支）  
- `2026-09-19-trace-panel-design.md`（Trace 仍按会话列出 runs）

**范围说明：** 工作台会话列表目前只能新建和打开。本轮把会话重命名和删除接到客户端。桌面继续只通过现有 HTTP 连接 Server，不直接改 JSONL。  
**不做：** 会话分支；运行反馈（用量、工具流式进度、失败后继续）；上下文压缩；`bash` / `edit` / `write`；扩展 Pi 厂商目录；改权限模式语义；改布局、系统标题栏和玻璃视觉。

---

## 1. 目标与非目标

### 1.1 目标

1. 会话列表可为每条会话重命名；空标题合法，列表显示「未命名会话」。
2. 会话列表可删除会话；删除前确认。删除后 JSONL 与该会话 Trace 一并去掉。
3. 运行中的会话可以重命名；删除必须先停止当前 run，否则拒绝。
4. 删掉当前会话后，自动打开列表中下一条最近更新的会话；没有剩余会话时回到未选中空态。
5. 现有布局、系统标题栏、`data-*` 冒烟选择器、权限确认流程保持不变。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 会话分支 | 用户本轮未选；实现量单独一轮 |
| 用量、工具进度、`continue()` | 下一轮运行反馈 |
| 上下文压缩 | 下一轮 |
| 运行中直接删除并自动 abort | 用户选择：删除前必须先停下 |
| Desktop 直接读写 JSONL | 会话权威仍在 Server |
| 全局 Trace 浏览器 | 删除会话时 Trace 一并删除，不另做入口 |

### 1.3 成功判据

在现有桌面工作台中：能改会话标题并在刷新后看到新标题；能确认后删除会话，列表中不再出现；运行中可改名、不可删除；删当前会话后若还有其他会话会自动打开下一条。现有单测与 Electron 冒烟继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 本轮范围 | 只做会话重命名和删除 |
| 接入方式 | `PATCH /sessions/:id` 与 `DELETE /sessions/:id`；桌面仍只走 HTTP |
| 运行中重命名 | 允许 |
| 运行中删除 | 拒绝，返回 409；用户先停止 |
| 删除确认 | 弹出确认框，写明会话标题 |
| 删当前会话之后 | 选中列表里下一条最近更新的会话；没有剩余则空态 |
| 删除时 Trace | 一并删除该会话的 Trace 与 spans |
| 标题规则 | 去掉首尾空格；允许空标题 |
| 操作入口 | 每条会话右侧的重命名、删除按钮，选中或悬停时可见 |

---

## 3. 架构

```text
Desktop SessionList
    │  HTTP: GET/POST /sessions
    │  HTTP: PATCH /sessions/:id   { title?: string }
    │  HTTP: DELETE /sessions/:id
    ▼
packages/server routes/sessions.ts
    │  校验 id、迁移状态、标题类型
    │  DELETE 前用 RunHub.findLiveRunBySession 判断是否忙碌
    ▼
JsonlPiSessionStore          SqliteTracePort
    │  updateTitle / delete      │  deleteBySessionId（先 spans 后 traces）
    ▼                            ▼
~/.agent2026/pi-sessions/    ~/.agent2026/data.sqlite
```

- Renderer 不 import Pi，也不直接读 JSONL。
- 会话列表排序保持现有规则：按 `updatedAt` 降序。
- 重命名成功后更新该会话 `updatedAt`，因此它会排到列表前面。
- 删除成功后调用 `MemoryRecaller.clearSession(sessionId)`；没有 recaller 时跳过。
- `registerSessionsRoutes` 增加 `hub`、`tracePort`、可选 `memoryRecaller` 依赖。现有 `GET` / `POST /sessions` 行为不变。

---

## 4. 契约

### 4.1 重命名

```http
PATCH /sessions/:id
Content-Type: application/json

{ "title": "新标题" }
```

- body 必须是对象，且包含字符串字段 `title`。缺字段、`title` 不是字符串、或 body 不是对象：400 `{ "error": "invalid_title" }`。
- `title` 去掉首尾空格后若为空：按未命名保存。
- 成功：200，body 为更新后的 `SessionSummary`：

```ts
{ id: string; title?: string; createdAt: string; updatedAt: string }
```

空标题时响应省略 `title`，与列表现有摘要一致。

### 4.2 删除

```http
DELETE /sessions/:id
```

成功：200 `{ "ok": true }`。

该会话存在活 run 时：409 `{ "error": "session_busy" }`。活 run 包括正在生成、执行工具、等待权限确认。`RunHub.findLiveRunBySession(sessionId)` 有结果即视为忙碌。

### 4.3 共用错误

| 情况 | 状态 | body |
|------|------|------|
| 非法 session id | 400 | `{ "error": "invalid_session_id" }` |
| 会话不存在 | 404 | `{ "error": "not_found" }` |
| 迁移失败 | 与现有会话接口相同 | 现有迁移失败响应 |

删除成功后：

- `GET /sessions/:id` → 404
- `GET /sessions/:id/runs` → 404
- `GET /sessions` 不再包含该 id

### 4.4 删除顺序

1. 校验 id、迁移状态、会话存在。
2. 若 `findLiveRunBySession` 命中，返回 409，不改任何存储。
3. 删除 JSONL 文件。
4. 删除该 `sessionId` 的 spans，再删除 traces。SQLite 已开启 `foreign_keys`。
5. `clearSession(sessionId)`。

若第 3 步失败：返回 500，JSONL 仍在，Trace 不动。  
若第 3 步成功、第 4 步失败：返回 500。会话已从列表消失；不重建 JSONL。残留 Trace 不能再从该会话入口打开，因为 `GET /sessions/:id/runs` 会先因会话不存在返回 404。

---

## 5. 界面

### 5.1 会话列表

- 现有选择器保留：`data-session-list`、`data-session-create`、`data-session-title-input`、`data-session-item`、`data-session-id`。
- 新增选择器：`data-session-rename`、`data-session-delete`、`data-session-rename-input`、`data-session-delete-confirm`。
- 每条会话右侧放重命名、删除。选中或悬停时可见。点击这两个按钮不触发选中会话。
- 现有「新建」对话框和点选打开会话的路径保持不变。

### 5.2 重命名

- 点重命名后，该行标题变成输入框，预填当前标题；空标题预填为空。
- Enter 或失焦保存；Esc 取消且不发请求。
- 保存前去掉首尾空格。空标题合法。
- 成功后刷新列表。运行中的会话也可以保存。
- 失败时该行保持编辑态和当前输入，工作台现有错误区显示原因。

### 5.3 删除

- 点删除后弹出确认框，文案包含会话标题；空标题显示「未命名会话」。确认按钮带 `data-session-delete-confirm`。
- 确认后才发 `DELETE`。取消则不删。
- 若返回 409：关闭确认框，错误区提示先停止当前运行，会话仍留在列表中。
- 删除成功后刷新列表。
- 若删的是当前会话：选中刷新后列表的第一条（即剩余会话中最近更新的一条），并加载其消息。列表为空则清空选中、消息和 Trace 面板状态，回到未选中空态。
- 若删的是其他会话：只刷新列表，当前对话不变。

---

## 6. 运行时行为

1. `PATCH` 只改 JSONL 头里的 `title` 与 `updatedAt`，不改消息正文。
2. 空标题写入时去掉 `title` 字段，与现在「创建时不填标题」一致。
3. `DELETE` 删除 `{sessionId}.jsonl`。文件本就不存在时按 404 处理。
4. 重命名不查询 `RunHub`。
5. 删除不自动 `abort`。409 之后，用户需用现有停止按钮结束 run，再删。
6. 权限、停止、`tool_start` 时机、插话与 follow-up 语义不变。
7. 切换到其他会话时，现有「若当前 run 仍在进行则先 stop」逻辑保持不变。本轮删除当前会话的前提是该会话已经空闲，因此删除路径不再额外 stop。

---

## 7. 错误处理

| 情况 | 行为 |
|------|------|
| 非法会话 id | 400，不改文件 |
| 会话不存在 | 404 |
| 迁移未完成 | 与现有会话接口一样失败 |
| 重命名 body 非法 | 400 `invalid_title` |
| 标题去掉首尾空格后为空 | 成功，按未命名保存 |
| 该会话仍有进行中的 run | `DELETE` 409 `session_busy`，JSONL 和 Trace 都不动 |
| JSONL 删除失败 | 500，Trace 不动 |
| Trace 删除失败 | 500；JSONL 已删则不重建 |
| 桌面重命名失败 | 保留输入，工作台错误区显示原因 |
| 桌面删除 409 | 确认框关闭，提示先停止当前运行 |

---

## 8. 测试与验收

### 8.1 自动化

- Store：`updateTitle` 写入新标题并刷新 `updatedAt`；空标题去掉 `title`；`delete` 后 `get` 为 `undefined`，列表不再包含该 id。
- Server：`PATCH` / `DELETE` 成功；非法 id；404；运行中 `DELETE` 409 且文件仍在；运行中 `PATCH` 成功；删除后 `GET /sessions/:id` 与 `GET /sessions/:id/runs` 为 404；删除后该会话 Trace 行消失。
- Desktop：重命名后列表显示新标题；删除需确认；删当前会话后选中下一条；没有剩余会话时回到空态；409 时会话仍在。
- 现有权限、停止、Trace、MCP、思考、插话冒烟继续通过。
- 新增冒烟：重命名后列表显示新标题；确认删除后该会话从列表消失。
- 测试继续使用假模型，不打真实网，不依赖真实 API Key。

### 8.2 手工

- 改名后刷新或重开应用，列表仍是新标题。
- 运行中可以改名；此时删除提示先停止。
- 停止后再删，列表中不再出现该会话，也无法再打开其 Trace。
- 删当前会话后，若还有其他会话，自动打开下一条。

---

## 9. 实施边界

- 主要改动面：`packages/shared` 会话 DTO、`packages/server` 的 session store / sessions 路由 / Trace 删除、`apps/desktop` 会话列表与 session store。
- 不改对话循环、权限、MCP、记忆写入白名单、窗口材质与玻璃视觉体系。
- 用户未要求时不提交 git。
