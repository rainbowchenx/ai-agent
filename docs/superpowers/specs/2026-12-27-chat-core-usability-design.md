# 对话主路径可用性 — 设计规格

**日期：** 2026-12-27  
**状态：** 已审阅，可实施  
**范围：** `apps/desktop` 工作台对话区、会话列表运行态、输入框键盘、按钮光标，以及助手消息的 Markdown 渲染。  
**不做：** 会话置顶 / 归档 / 导出；Ask User 卡片；`@` 文件与 `/` skill；服务端协议；液态玻璃材质体系；系统标题栏；现有 `data-*` 冒烟选择器。

本轮只把对话主路径做到能看清、能操作。后续切片再补会话管理和 Agent 交互。

---

## 1. 目标与非目标

### 1.1 目标

1. 助手消息按 Markdown 渲染标题、列表、表格、代码块、行内代码和加粗；原始 HTML 与外链脚本都不能执行。
2. 运行中时，左侧会话和中间对话都能看出当前任务在跑，并有轻量动画。
3. 可点击控件悬停时显示手型光标；禁用时显示不可用光标。
4. 输入框 `Enter` 发送、`Shift+Enter` 换行；中文输入法组字过程中按 `Enter` 只确认候选，不发送。
5. 会话已选中且空闲时，输入区始终露出「压缩上下文」；未满 5 轮用户消息时按钮可见但不可点，并说明还差几轮。
6. 保留现有布局、权限确认、压缩服务端规则和全部现有 `data-*` 冒烟选择器。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 引入 `react-markdown` 或代码高亮库 | 已确认复用现有 `renderSafeMarkdown` |
| 渲染可点击外链 | 现有渲染器故意不生成 `<a>`，避免不可信内容跳转 |
| 用户消息也走 Markdown | 用户输入保持原文，避免误渲染 |
| 会话右键菜单、置顶、归档、导出 | 下一轮会话管理 |
| Ask User、`@`、`/` | 下一轮 Agent 交互；当前内核没有对应事件 |
| 改压缩保留最近 4 轮的服务端语义 | 只改入口可见性，不改压缩规则 |
| 大面积动效或换主题 | 只补运行态反馈 |

### 1.3 成功判据

- 助手回复里的 `# 标题`、列表、表格、代码块在对话气泡中按结构显示，`<script>` 仍以纯文本出现。
- 发送后立刻看到「正在思考」或流式光标；左侧当前会话显示运行中。
- 发送、停止、会话项、导航等按钮悬停为手型。
- 英文输入 `Enter` 发送；中文输入法组字时 `Enter` 不发送。
- 选中会话且空闲时能看到压缩入口；超过 4 轮用户消息后可点击压缩。
- `pnpm test` 与 Electron 冒烟继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 本轮范围 | 对话主路径可用性 |
| Markdown | 复用 `@agent2026/shared` 的 `renderSafeMarkdown` |
| 渲染对象 | 仅助手消息正文；思考块保持纯文本 |
| 流式渲染 | 内容增长时持续渲染；未闭合代码块允许暂时按普通文本显示 |
| 运行提示 | 左侧当前会话加运行点；中间对话在尚无助手正文时显示「正在思考」 |
| 动画 | 运行点呼吸、思考省略号；`prefers-reduced-motion` 时停动画 |
| 光标 | 全局给 `button`、`[role="button"]`、可点会话行加 `cursor: pointer` |
| 回车 | `Enter` 发送前检查 `event.nativeEvent.isComposing` 与 `keyCode === 229` |
| 压缩入口 | 有选中会话、状态不是 `running`、且未在压缩中时显示按钮 |
| 压缩可用 | 仍要求用户轮次 `> 4`，且未被 `compactLocked` 锁住 |
| 压缩禁用文案 | 轮次不足时显示「再完成 N 轮对话后可压缩」，N = `5 - userTurnCount`；压缩锁定时显示「请先再发一轮后再压缩」 |

---

## 3. 架构

```text
Composer keydown
  -> isComposing? 忽略发送
  -> Enter 且非 Shift: requestSubmit

Assistant bubble
  -> stripDiffReportFence(content)
  -> renderSafeMarkdown(text)
  -> 气泡内安全 HTML

Run status === running
  -> SessionList 当前项 data-session-running
  -> ChatPane 若还没有 streaming 助手正文: RunActivity「正在思考」
  -> 已有 streaming 正文: 保留现有 ▍ 光标
```

桌面端继续只渲染已有 run 投影，不新增 HTTP/WS 事件。Markdown 渲染发生在客户端。压缩仍走现有 `POST /sessions/:id/compact`。

---

## 4. 组件与数据流

### 4.1 助手 Markdown

- `MessageBubble` 在 `item.kind === "assistant"` 时，对 `stripDiffReportFence(item.content)` 调用 `renderSafeMarkdown`。
- 用 `dangerouslySetInnerHTML` 写入已转义 HTML。空内容且 `streaming` 时仍显示 `…`，此时不走 Markdown。
- 用户消息、错误、压缩说明、权限卡、工具卡保持现状。
- 新增 `.message-markdown` 样式：标题、列表、表格、`pre`/`code` 在气泡内可读，深浅主题都要对比足够。

### 4.2 运行态

- `SessionList` 读取 `run.sessionId` 与 `run.status`。当前跑着的会话项加 `data-session-running` 和可见圆点，文案为「运行中」。
- `ChatPane` 在 `status === "running"` 且消息列表里还没有带正文的 streaming 助手消息时，在列表底部插入 `data-run-activity`，文案「正在思考」。
- 已有 streaming 助手正文后，去掉「正在思考」，只保留气泡内流式光标。
- 对话头继续保留第一条 `.session-header span.font-mono` 文本 `sessionId · {status}`，冒烟 `waitForRunStatus` 仍按 `· ${status}` 判断。
- 运行结束后，左侧运行点和中间活动条都消失。

### 4.3 光标

- 在 `styles.css` 增加：

```css
button:not(:disabled),
[role="button"]:not([aria-disabled="true"]),
summary,
.session-item,
.session-row-action,
.nav-item:not(:disabled) {
  cursor: pointer;
}

button:disabled,
[aria-disabled="true"] {
  cursor: not-allowed;
}
```

- 文本输入、滑块轨道保持各自原有光标。

### 4.4 键盘

- 抽出 `shouldSendOnEnter(event)`：
  - `event.key !== "Enter"` → false
  - `event.shiftKey` → false
  - `event.nativeEvent.isComposing` 或 `event.keyCode === 229` → false
  - 其余 → true
- Composer `onKeyDown` 仅在 `shouldSendOnEnter` 为 true 时 `preventDefault` 并 `requestSubmit`。
- 会话重命名输入框的 `Enter` 保存逻辑保持不变，它不走 Composer。

### 4.5 压缩入口

- `canShowCompact` 改为：有 `selectedSessionId`，`status !== "running"`，且 `compacting` 为 false 时返回 true。轮次和 `compactLocked` 不再决定是否显示。
- 新增 `canRunCompact`：在 `canShowCompact` 为 true 的前提下，用户轮次 `> 4` 且未锁定。
- Composer 在可显示时渲染 `[data-compact-context]`。`canRunCompact` 为 false 时按钮 `disabled`，旁边用 `data-compact-hint` 显示提示：用户轮次不足 5 时写「再完成 N 轮对话后可压缩」，其中 N = `5 - userTurnCount`；若因压缩锁定而不可点，写「请先再发一轮后再压缩」。
- 运行中、压缩中仍不显示该按钮，避免和停止 / 插话抢位置。

---

## 5. 错误处理

- Markdown 渲染失败时回退为纯文本 `item.content`，对话不能空白。
- 压缩请求失败继续走现有 `error` 条，不关闭输入框。
- 输入法组字时忽略发送，不弹出错误。
- 没有选中会话时，输入框仍禁用，压缩入口不出现。

---

## 6. 测试

- 单测：`shouldSendOnEnter` 覆盖普通 Enter、Shift+Enter、isComposing、keyCode 229。
- 单测：`canShowCompact` / `canRunCompact` 覆盖空闲显示、轮次不足禁用、超过 4 轮可点、运行中隐藏。
- 单测：助手气泡源码包含 `renderSafeMarkdown` 与 `data-message-markdown`。
- 单测：现有 `renderSafeMarkdown` 继续证明脚本被转义、链接不成 `<a>`。
- 组件源码测试：Composer 键盘处理调用 `shouldSendOnEnter`；SessionList 含 `data-session-running`。
- 冒烟：现有用例继续通过。新增或扩展一条：历史助手消息含 `#` 标题时，对话区出现对应标题文本，且页面没有可执行脚本节点。
- 现有 `[data-compact-context]` 冒烟在 5 轮后仍能看到并点击该按钮。

---

## 7. 约束

- 桌面端只走 HTTP/WS。
- 不改系统标题栏。
- 不删除或改名现有 `data-*` 选择器，包括 `data-composer-input`、`data-composer-send`、`data-stop-run`、`data-compact-context`、`data-session-item`、`data-message-kind`。
- 对话头第一条 `.session-header span.font-mono` 必须继续包含 `· ${status}`，不得在它前面插入新的 `span.font-mono`。
