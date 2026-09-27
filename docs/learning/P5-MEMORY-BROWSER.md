# P5 — 记忆浏览器（Phase A · 浏览 / 搜索 / 遗忘）

**日期：** 2026-09-27  
**规格：** `docs/superpowers/specs/2026-09-27-memory-browser-design.md`  
**计划：** `docs/superpowers/plans/2026-09-27-memory-browser.md`  
**前置：** P3 写路径 · P4 读路径 · P2.5 OpenViking

## 带走

1. **门控**  
   OV `enabled` + status `ready` + ToolPort 存在。**不**依赖 `autoDistill` / `autoRecall`；与 distill/recall 开关解耦。

2. **四 REST 端点**  
   Server `browse-openviking` 白名单调 OV MCP，Desktop 经 HTTP 访问：

   | 端点 | 能力 |
   |------|------|
   | `GET /memory/tree` | 列目录树（默认根 `viking://~/memories/`） |
   | `GET /memory/item?uri=` | 读文件全文 |
   | `POST /memory/search` | 语义搜索（body: `{ query, limit? }`） |
   | `DELETE /memory/item` | 遗忘（body: `{ uri }`） |

3. **搜索降级**  
   先 `openviking__find`；无命中或失败再 `openviking__search`（`mode: "list"`）。响应 `source`: `"find" | "search" | "empty" | "error"`。

4. **Desktop 整页**  
   侧栏「记忆系统」→ `AppView = "memory"`；左树 + 右详情/搜索结果；遗忘需 `window.confirm` 二次确认。

5. **已知限制**  
   `forget` 成功后**不**清 `MemoryRecaller` 会话缓存；已删记忆在同 session 内仍可能被 auto-recall 注入，直至新 session 或手动 refresh。

```text
Desktop MemoryBrowserPage
    → GET tree / item / POST search / DELETE item
packages/server browse-openviking
    → 白名单 ToolPort.execute → openviking__*
```

## MCP 工具名映射

| 能力 | 首选 | 降级 | 典型 args |
|------|------|------|-----------|
| 列目录 | `openviking__list` | `openviking__ls` | `{ uri }` |
| 读内容 | `openviking__read` | （无） | `{ uri }` |
| 搜索 | `openviking__find` | `openviking__search` | find: `{ query, limit }`；search: `{ query, mode: "list", limit }` |
| 遗忘 | `openviking__forget` | （无；缺工具 → 501） | `{ uri }` |

**禁止：** `write` / `remember` 等非浏览白名单工具。

## 手工冒烟

- [ ] OV ready + 有 distill 数据 → 记忆页见树 → 打开 `.md` 见 frontmatter / `when` / `do`
- [ ] 搜索已知偏好关键词 → 命中
- [ ] 遗忘该 uri → 确认 → 树刷新、再搜无命中
- [ ] 关闭长期记忆（OV disabled）→ 记忆页空态；工作台对话仍可用

## 参考

| 资源 | 用途 |
|------|------|
| 规格 | `2026-09-27-memory-browser-design.md` |
| 写路径 | `P3-MEMORY-DISTILL.md` |
| 读路径 | `P4-MEMORY-RECALL.md` |
