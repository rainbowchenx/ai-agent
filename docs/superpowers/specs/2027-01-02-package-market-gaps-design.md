# 市场确认、类型校正与扩展加载 — 设计规格

**日期：** 2027-01-02  
**状态：** 已审阅，可实施  
**关联：**  
- `2027-01-02-package-plugin-install-design.md`（skill / prompt / extension 已能安装、生效、停用、卸载和再安装）  
- `2026-12-29-pi-package-marketplace-design.md`（目录浏览与安装入口）  
- `2026-09-20-ask-all-permission-design.md`（询问卡与权限确认卡保持现有交互）

**范围说明：** 处理当前仍影响使用的三件事：扩展确认接到现有询问卡；打开详情和安装时按包的实际声明校正类型；补常见导入桩，让更多公开扩展能加载并露出工具和命令。桌面继续只走 HTTP/WS。  
**不做：** 在桌面绘制 Pi 终端界面；应用 theme；引入 `pi-coding-agent` 产品层；写入 `~/.pi`；git / 本地路径安装；对全部目录做全量 packument 扫描。

---

## 1. 目标与非目标

### 1.1 目标

1. 扩展命令或扩展工具调用 `ctx.ui.confirm` 时，当前对话出现现有询问卡，选项为「是」和「否」。
2. 用户选择后，扩展按该结果继续。没有会话、超时、停止运行或关闭会话时，确认结果为否。
3. 点开市场中的某个包后，详情中的类型和能否安装按该包实际声明校正。
4. 安装和更新使用同一套校正规则，避免关键词误标挡住本可安装的包，或放进实际不能装的包。
5. 公开扩展常见的 Pi 导入落到本地兼容层。能加载的扩展继续注册工具和命令。
6. 终端绘制、快捷键、自定义界面继续记警告，已注册的工具和命令保持可用。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 绘制 Pi TUI | 本产品是 Electron 工作台，本轮只保证加载和工具/命令 |
| 全量重算目录类型 | 目录有几千个包，全量 packument 会变慢并碰到限流 |
| 应用 theme | theme 面向 Pi TUI |
| 系统弹窗做确认 | 与现有询问卡不一致 |

### 1.3 成功判据

在现有桌面工作台中：会确认的扩展命令能弹出询问卡并按选择继续；曾被关键词误标的包，打开详情后类型和安装按钮与实际内容一致；至少一个能加载的公开扩展在市场中显示工具或命令。现有单测继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 确认界面 | 复用现有询问卡，按钮为「是」「否」 |
| 命令确认通道 | `POST /packages/commands` 挂起；桌面轮询待确认项并提交回答 |
| 工具确认通道 | 走当前运行的 WS，发出与 `ask_user` 同类的询问事件 |
| 类型校正时机 | 打开详情、安装、更新 |
| 类型来源 | 优先 `pi.skills` / `pi.prompts` / `pi.extensions` / `pi.themes`；都没有时回退关键词 |
| 列表展示 | 继续先用关键词，打开速度保持现状 |
| 扩展兼容 | 补常见导入空实现；不支持的界面接口记警告 |

---

## 3. 使用方式

扩展要确认时，当前会话出现询问卡。标题和说明来自扩展；没有说明时只显示标题。用户点「是」或「否」后，卡片变为已回答，扩展继续执行。

市场列表仍先按关键词展示。点开某个包后，详情改显示校正后的类型。若校正后可以安装，安装按钮可用；若校正后只含 theme，安装按钮不可用，并显示「主题包目前不能安装」。

扩展能加载时，市场继续显示它注册的工具和命令。若同时用了终端界面接口，警告仍显示在已安装项下方。

---

## 4. 架构

```text
工具市场 / 对话
    │  HTTP：GET /packages/catalog/:name
    │        POST /packages/commands
    │        GET /packages/confirms?sessionId=
    │        POST /packages/confirms
    │  WS：现有 run 通道追加扩展确认事件
    ▼
packages/server
    │  读取 npm packument 的 pi 声明，校正类型
    │  扩展 confirm 挂起，等待询问卡回答
    │  常见 Pi 导入走本地兼容层
    ▼
询问卡
    命令确认：桌面轮询待确认项后插入当前会话
    工具确认：运行中的 WS 事件插入当前会话
```

- Renderer 不访问 npm，不 import Pi。
- 不把 Pi 原始事件透传给桌面。
- 测试使用临时包根目录和假 registry，不访问真实 npm，不碰真实 `~/.agent2026`。

---

## 5. 契约

### 5.1 包详情

`GET /packages/catalog/:name` 返回单个 `CatalogPackage`。

校正规则：

1. 读取该包 latest 的 packument。
2. 若 latest 版本含 `pi` 对象，按下面规则生成 `types`。字段为非空字符串，或非空数组，都算声明了该类资源：
   - `pi.skills` → `skill`
   - `pi.prompts` → `prompt`
   - `pi.extensions` → `extension`
   - `pi.themes` → `theme`
3. 若 `pi` 缺失，或上述四个字段都空，回退 `typesFromKeywords`。
4. 再用现有 `catalogInstallability` 计算 `installable` 和 `installBlockReason`。

列表接口保持现状。详情成功后，桌面用返回结果更新当前选中项；若该包已在当前列表中，同步改这一条的类型和安装状态。

安装和更新在真正下载前，也走同一套校正。校正后不可安装则返回 400。

### 5.2 命令确认

`POST /packages/commands` 行为保持：成功返回 `{ text, notices }`，并把结果写入会话。

当命令处理函数调用 `confirm` 时：

- 请求体必须带 `sessionId`。没有 `sessionId` 时立即返回否，不创建待确认项。
- Server 创建 `{ requestId, sessionId, title, message }`，挂起该命令。
- 桌面在命令请求未完成期间，轮询 `GET /packages/confirms?sessionId=`。
- 有待确认项时，桌面在当前会话插入询问卡。
- 用户回答后，桌面 `POST /packages/confirms`，请求体为 `{ requestId, allow }`，`allow` 为布尔值。
- Server 将对应确认完成，命令继续。

`GET /packages/confirms?sessionId=` 返回 `{ confirms: Array<{ requestId, sessionId, title, message }> }`。

### 5.3 工具确认

扩展工具在某次 run 中调用 `confirm` 时，Server 通过该 run 的 WS 发出询问事件。事件带 `requestId`、问题和「是」「否」选项。桌面复用现有询问卡。用户回答走现有询问回答通道。

run 结束、停止或会话切换时，未回答确认按否完成。

### 5.4 询问卡

现有询问卡增加确认模式：有选项时继续显示选项按钮；确认模式固定选项为「是」「否」。自由输入框在确认模式下不出现。

---

## 6. 扩展加载

继续用 jiti 和现有兼容模块。本轮补充公开扩展常见导入的本地空实现，至少覆盖：

- `@earendil-works/pi-coding-agent`
- `@mariozechner/pi-coding-agent`
- `@earendil-works/pi-tui`
- `@mariozechner/pi-tui`

若扩展还导入上述包的常见子路径，或导入后立刻访问当前未提供的命名导出，加载器提供空实现或空对象，避免因为缺一个导出就整包失败。新增空实现不把 TUI 画到桌面。

`registerTool`、`registerCommand`、`on`、`ctx.ui.notify`、`ctx.ui.confirm` 保持现有语义。`confirm` 改为真正等待用户选择。

---

## 7. 失败处理

| 情况 | 处理 |
|------|------|
| 详情 packument 读取失败 | 详情保留关键词类型，并提示类型可能不准 |
| 校正后只含 theme | 安装按钮不可用，安装接口返回 400 |
| 命令确认没有 sessionId | 立即返回否 |
| 确认超时，默认 300 秒 | 按否完成，命令继续或按扩展自身逻辑结束 |
| 用户在确认期间离开会话 | 未回答确认按否完成 |
| 扩展缺少不常用导入 | 尽量空实现后继续加载 |
| 扩展加载仍失败 | 包保持已安装，市场显示警告 |

---

## 8. 界面

- 详情在校正完成前可继续显示列表中的类型；校正完成后换成新类型。
- 校正失败时，详情显示「类型可能不准」。
- 确认卡标题使用扩展给出的标题；说明非空时显示说明。
- 保留现有 `data-package-market`、`data-package-item`、`data-package-install`、`data-ask-user-*` 选择器。确认卡继续使用 `data-message-kind="ask_user"`。

---

## 9. 测试与验收

自动化：

- 假扩展命令调用确认：有会话时等到回答；`allow: true` 继续；`allow: false`、超时、无会话都返回否。
- 假扩展工具在 run 中确认：WS 出现询问事件；停止 run 后未回答确认作废。
- 详情校正：`pi.extensions` 存在时，即使关键词只有 theme，也返回可安装；`pi.skills` 存在而关键词只有 prompt 时，详情类型为 skill。
- 安装使用校正结果：关键词只标 theme、实际带 extension 的假包可以安装。
- 假扩展导入常见 Pi 模块后能加载，并注册工具和命令。
- 现有市场、安装、停用、卸载测试继续通过。

手工：

- 打开一个曾被误标的包，确认详情类型和安装按钮与实际内容一致。
- 执行一个会确认的扩展命令，确认对话出现询问卡，选择后出现命令结果。
- 安装一个能加载的公开扩展，确认市场显示其工具或命令；若它使用终端界面，警告仍在，已注册资源仍可用。

---

## 10. 实现边界

- 列表不在本轮改成全量精确类型。
- 确认超时沿用现有询问等待时限。
- 桌面仍只通过 HTTP/WS 连接 Server。
- 不改布局、系统标题栏和玻璃视觉。
