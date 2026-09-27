# 记忆浏览器（Phase A · 浏览 / 搜索 / 遗忘）— 设计规格

**日期：** 2026-09-27  
**状态：** 草案（计划已就绪，待实现）  
**实现计划：** `docs/superpowers/plans/2026-09-27-memory-browser.md`  
**关联：**  
- `2026-09-19-rsi-memory-design.md`（可视化 / 人机共治后置项之一）  
- `2026-09-27-memory-distill-design.md`（写路径；URI 形如 `viking://~/memories/agent2026/…`）  
- `2026-09-27-memory-recall-design.md`（读路径；本规格**不**改注入逻辑）  
- `2026-09-26-openviking-mcp-design.md` / embedding（OV ready + MCP）  

**范围说明：** Desktop 侧栏「记忆系统」整页：左树 + 右列表/详情；Server REST 门面白名单调 OV MCP，支持浏览、语义搜索、带确认遗忘。  
**不做：** MemoryPort、编辑/新建记忆、探索冻结 UI、候选审阅台、改 Runner / 权限核心、设置页内嵌第二套浏览器。

---

## 1. 目标与非目标

### 1.1 目标

1. **入口：** 侧栏「记忆系统」从 stub 变为可点的整页（`AppView = "memory"`）。  
2. **浏览：** 按 `viking://` 层级展开目录树；选中目录看子项，选中文件读全文。  
3. **搜索：** 顶栏查询经 Server 调 `openviking__find`（空/失败再 `search`），结果进右栏。  
4. **遗忘：** 详情（或结果行）提供「遗忘」；二次确认后 `DELETE` → MCP `forget`；成功后刷新树并清选中。  
5. **门控：** 仅 `mcpServers.openviking.enabled === true` 且 OV status === `ready` 时调 MCP；否则整页空态（原因 + 跳转设置）。**不**依赖 `autoDistill` / `autoRecall`。  
6. **边界：** 逻辑在 `packages/server` + `packages/shared` 视图类型 + `apps/desktop`；**禁止** `packages/core` 依赖 OV；浏览器 MCP 调用**绕过** PermissionBroker（系统门面，与 consolidator/recaller 同模式）。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| `MemoryPort` | 与 distill/recall 一致：本切片 MCP 足够；Port 后置 |
| 编辑 / 手动写入记忆 | Phase 后置；本切片只读 + 删 |
| 批量遗忘 / 回收站 | MVP 单条确认即可 |
| 改 auto-recall 注入或 distill 流水线 | 正交 |
| Desktop 直连 OV HTTP / MCP | 一律经 Agent Server REST |
| 新视觉体系 / 营销向 landing | 沿用 app-shell / settings 既有语言 |
| CI 真 OV | 单测 mock ToolPort |

### 1.3 成功判据（一句话）

OV ready 且 distill 已写入 → 打开记忆页可见 `agent2026/…` 树 → 能打开 `.md` → 用偏好关键词搜到 → 确认遗忘后树中消失且再搜不到；OV 关闭时仅空态，对话不受影响。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 入口 | 侧栏整页（非设置子页、非对话抽屉） |
| MVP | 浏览 + 搜索 + 遗忘（确认） |
| API | Server REST 门面 → OV MCP |
| 布局 | 左树 + 右列表/详情 |
| 搜索 | 经 REST 调 find（再 search 降级） |
| 实现取向 | 薄 REST + 直调 MCP（不先抽 MemoryPort；不挂在 `/openviking/*` 运维命名空间） |
| 权限 | 系统白名单绕过 Broker；UI 仍二次确认遗忘 |
| 开关 | 仅 OV enabled+ready；与 autoDistill/autoRecall 解耦 |

---

## 3. 架构

### 3.1 分层

```text
apps/desktop
  AppView "memory"
  MemoryBrowserPage
    顶栏：标题 + 搜索
    左：树（GET /memory/tree）
    右：子列表 / 详情（GET /memory/item）/ 搜索结果（POST /memory/search）
    遗忘确认 → DELETE /memory/item
        │ HTTP
packages/server
  routes/memory.ts（扩展）
  memory/browse-openviking.ts
    白名单 ToolPort.execute → openviking__*
        │
  OpenViking MCP（list / read / find / search / forget）
packages/shared
  MemoryTreeNode / MemoryItemView / MemorySearchHit / …
packages/core
  无变更
```

### 3.2 `browse-openviking` 职责

- 解析 / 校验 `uri`（仅允许 `viking://` 前缀；拒绝路径穿越式奇怪输入）。  
- 门控：enabled + ready + port 存在。  
- 白名单执行工具；超时（建议与 recall 同量级或略宽，如 15–30s）。  
- 将 MCP 原始文本/JSON **规范化**为 shared 视图类型（解析失败 → 空列表或 502 + reason，勿把原始堆栈甩给 UI）。

### 3.3 MCP 工具映射（实现锁定表）

以运行时 `tools/list` 为准；下表为**首选名 → 降级**。计划阶段用 mock 固定首选名；冒烟时若 OV 工具名不同，只改映射常量。

| 能力 | 首选 | 降级 | 典型 args |
|------|------|------|-----------|
| 列目录 | `openviking__list` | `openviking__ls` / `search`+`mode:"list"` | `{ uri }` 或 `{ path }` |
| 读内容 | `openviking__read` | （无则 search/find 摘要不够 → 502） | `{ uri }` |
| 搜索 | `openviking__find` | `openviking__search` | find: `{ query, limit }`；search: `{ query, mode:"list", limit }` |
| 遗忘 | `openviking__forget` | （无降级；缺工具 → 501） | `{ uri }` |

**禁止：** `write` / `remember` / 非 openviking server 工具。

默认树根：`viking://~/memories/`（与 distill 写入前缀 `viking://~/memories/agent2026/…` 一致）。

---

## 4. API 合同

均挂在既有 memory 路由模块旁；JSON；错误体建议 `{ ok: false, reason: string }`。

### 4.1 `GET /memory/tree`

- Query：`uri` 可选，默认根 `viking://~/memories/`。  
- 200：`{ uri, nodes: MemoryTreeNode[] }`  
- 503：OV 未 ready / 无 port  
- 502：MCP 调用失败  

```ts
type MemoryTreeNode = {
  uri: string;
  name: string;          // 末段显示名
  kind: "dir" | "file" | "unknown";
  /** 可选摘要一行 */
  preview?: string;
};
```

### 4.2 `GET /memory/item`

- Query：`uri` 必填。  
- 200：`MemoryItemView`  
- 400：缺 uri；404：OV 表示不存在（若可区分）；503/502 同上  

```ts
type MemoryItemView = {
  uri: string;
  content: string;       // markdown/文本原文
  contentType?: "text" | "markdown";
};
```

### 4.3 `POST /memory/search`

- Body：`{ query: string; limit?: number }`（query 空 → 400；limit 默认 20、硬顶 50；query 截断上限与 recall 类似，如 500 字符）。  
- 200：`{ query, hits: MemorySearchHit[], source: "find" | "search" | "empty" }`  
- 503/502 同上  

```ts
type MemorySearchHit = {
  uri?: string;
  title: string;
  snippet: string;
  score?: number;
};
```

解析可复用 / 扩展 `format-recall` 中的解析启发式；浏览器需要尽量抽出 `uri` 以便点进详情与遗忘。

### 4.4 `DELETE /memory/item`

- Body：`{ uri: string }`（缺省 → 400）。  
- 200：`{ ok: true, uri }`  
- 501：无 forget 工具；503/502 同上  

成功后**不**强制清 recall 会话缓存（可接受短暂「已删仍可能被旧缓存注入」；可选：调用 `memoryRecaller` 全清或按 session 清——**本切片不做**，记入后续）。

### 4.5 与现有路由共存

保留：`GET /memory/distill/status`、`POST /sessions/:id/memory/refresh`。本切片只追加上述四端点。

---

## 5. Desktop UI

### 5.1 导航

- `AppView`：`"workbench" | "settings" | "memory"`。  
- `app-shell`：「记忆系统」绑定 `view: "memory"`（去掉 disabled）。  
- `App.tsx`：按 view 渲染 `MemoryBrowserPage`（与 workbench/settings 并列）。

### 5.2 页面结构

```text
┌─────────────────────────────────────────────┐
│ 记忆系统          [ 搜索框………… ] [搜索]    │
├──────────┬──────────────────────────────────┤
│ 树       │ 右栏：                             │
│ memories │  - 选中 dir → 子节点列表           │
│  └ agent │  - 选中 file / 点结果 → 正文       │
│     └ …  │  - [遗忘]（file / 带 uri 的 hit） │
└──────────┴──────────────────────────────────┘
```

- **空态（OV 不可用）：** 居中说明 + 「打开设置 → 长期记忆」。  
- **空树（ready 但无节点）：** 「暂无记忆；对话结束后自动提炼会写入此处」。  
- **遗忘：** `window.confirm` 或既有对话框模式即可；文案含完整 `uri`；确认前禁用重复点击。  
- **加载 / 错误：** 右栏或顶栏短文案；不阻塞整壳。  
- **样式：** 复用现有 CSS 变量与 sidebar/main 节奏；可用简单 split pane（flex），无需新组件库。

### 5.3 API 客户端

`apps/desktop/src/lib/api.ts` 增加 `fetchMemoryTree` / `fetchMemoryItem` / `searchMemory` / `deleteMemoryItem`；页面用本地 state 即可（不必强行进 zustand，除非与现有模式一致时更自然）。

---

## 6. 错误与边界

| 场景 | 行为 |
|------|------|
| OV disabled / stopped / needs_config / error | 503 + UI 空态 |
| find 因 embedding 失败 | search 降级；皆失败 → hits=[] + source empty/error 文案 |
| forget 后树仍缓存旧节点 | 成功后重新 `GET tree` 当前父节点；搜索结果移除该 uri |
| 超大文件 | 前端可截断展示（如 200KB）并提示；Server 可不截断或硬顶（实现计划定一数） |
| 并发遗忘 | 以最后一次响应为准；按钮 loading |
| 恶意 uri | Server 校验 `viking://` 前缀；拒绝 `..` 式怪异段（若 OV 已自校验可简化） |

---

## 7. 测试与冒烟

### 7.1 单测（必做）

- `browse-openviking`：list/read/find→search/forget 白名单；拒绝 write；门控失败。  
- routes：tree/item/search/delete 状态码与 body（mock browse 层或 ToolPort）。  
- Desktop：可选轻测 api wrapper；页面以手工冒烟为主。

### 7.2 手工冒烟

1. OV ready + 有 distill 数据 → 记忆页见树 → 打开 `.md` 见 frontmatter/`when`/`do`。  
2. 搜索已知偏好关键词 → 命中。  
3. 遗忘该 uri → 确认 → 树刷新、再搜无命中。  
4. 关闭长期记忆 → 记忆页空态；工作台对话仍可用。

---

## 8. 文件触点（预期）

| 区域 | 文件 |
|------|------|
| shared | `memory-item.ts` 或新 `memory-browser.ts`；`api.ts` / `index.ts` 导出 |
| server | `memory/browse-openviking.ts` + test；`routes/memory.ts` + test；`createApp` 注入 port/status |
| desktop | `ui-store` AppView；`app-shell`；`App.tsx`；`components/memory/memory-browser-page.tsx`（+ 小组件）；`lib/api.ts`；少量 CSS |

---

## 9. 后续（明确不在本切片）

- Phase B+：编辑、候选审阅、用量/图谱、与 recall 缓存联动失效。  
- MemoryPort 统一 write/recall/browse。  
- 批量遗忘、导出。

---

## 10. 自检清单

- [x] 无 TBD/占位实现细节未标「实现时锁定」  
- [x] 与 distill URI、recall find/search 降级一致  
- [x] 不引入 MemoryPort / 不改 Runner  
- [x] 遗忘仅 UI 确认 + 服务端单 uri；无静默批量删  
- [x] 门控与 autoDistill/autoRecall 解耦  
