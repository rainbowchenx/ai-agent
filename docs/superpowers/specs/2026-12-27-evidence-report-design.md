# 文件发现、证据定位与结构化报告 — 设计规格

**日期：** 2026-12-27  
**状态：** 已审阅，可实施  
**关联：** `docs/IMPORTANT-agent-client-roadmap.md` 第一批第三项 D01–D03

**范围说明：** 在已绑定工作区内提供只读文件发现和可点击证据，并把双文档比对结果收成结构化报告。桌面继续只通过 HTTP/WS 连接 Server。  
**不做：** D04 主区对话/结果切换、D05 导出、D06 全面降级回归、改布局和玻璃视觉。

---

## 1. 目标

1. 模型不知道路径时，也能在工作区内列出目录、搜索文本并按行段读取。
2. 用户可直接选择工作区内的文本文件，相对路径写入输入框。
3. 读取类工具返回来源标识、相对路径、内容版本、行段和摘录。客户端只展示服务端校验过的引用。
4. 比对任务结束后给出结构化报告。缺一侧时显示缺口。格式异常时保留原回答和仍有效的条目。

---

## 2. 契约

### 2.1 工具

- 新增 `list_dir`、`search_text`。`read_file` 增加可选 `startLine`、`endLine`。
- 默认配置启用这三项只读工具。默认权限自动放行它们。
- 忽略 `.git`、`node_modules`、`dist`、`out`、`coverage` 和敏感文件。
- 只接受 UTF-8 文本。编码失败、截断或被排除的文件标记 `complete: false`。
- `list_dir` / `search_text` 支持 `offset`、`limit`。工具响应取消信号。

### 2.2 证据

工具结果首行：

```text
EVIDENCE {"sourceId":"src_…","path":"docs/a.md","version":"sha256:…","startLine":1,"endLine":12,"complete":true,"excerpt":"…"}
```

- `GET /sessions/:id` 增加 `evidence` 与 `report`。
- `GET /sessions/:id/preview?sourceId=` 按当前文件重算版本。版本变化时返回 `stale: true` 和当前摘录。

### 2.3 报告

助手可在回答末尾输出：

````markdown
```diff-report
{ "goal": "", "coverage": [], "diffs": [], "pending": [], "next": [] }
```
````

- 只保留能对上本次 `sourceId` 的引用。
- 缺旧文或新文时，该条目标为缺口。
- JSON 损坏时 `malformed: true`，仍返回已解析条目和原回答。

---

## 3. 桌面

- 输入框增加“选文件”，仅接受当前会话工作区内的 `.txt` / `.md`。
- 对话中若有报告，在原回答下方展示覆盖、差异、待确认和下一步。
- 点击引用打开本地预览。过期引用标明失效。
- 保留现有聊天、工具卡和冒烟选择器。

---

## 4. 测试

- 目录逃逸、敏感文件、忽略项、截断和分页。
- 证据解析、过期预览、报告缺侧与损坏 JSON。
- 默认模式下列目录和搜索不弹权限卡。
- 现有单测与 Electron 冒烟继续通过。
