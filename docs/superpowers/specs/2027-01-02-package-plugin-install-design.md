# 市场插件安装与扩展生效 — 设计规格

**日期：** 2027-01-02  
**状态：** 已审阅，可实施  
**关联：**  
- `2026-12-29-pi-package-marketplace-design.md`（目录、skill / prompt 安装与加载已实现；本规格放开 extension 安装与生效）  
- `2026-12-25-pi-agent-kernel-design.md`（Desktop 只走 HTTP/WS；不把 `pi-coding-agent` 当主路径）  
- `2026-09-20-ask-all-permission-design.md`（权限确认卡与 `tool_start` 时机保持）  
- `2026-09-26-mcp-toolport-design.md`（通用 MCP 继续走现有设置与挂载；本轮不把 `pi-mcp-adapter` 当成必须跑通的样例）

**范围说明：** 工具市场里，skill、prompt、extension 都要能安装、生效、显示、停用、卸载和再安装。主题包继续只浏览。扩展由 Server 用兼容接口加载，把注册的工具和命令接进现有对话。桌面继续只通过现有 HTTP/WS 连接 Server。  
**不做：** 完整兼容 Pi 命令行扩展（终端渲染、快捷键、自定义界面组件）；应用 theme；引入 `pi-coding-agent` 产品层；写入 `~/.pi`；调用本机 `pi install`；执行 npm 生命周期脚本；把扩展放进独立进程；git / 本地路径安装；项目级作用域；改布局、系统标题栏和玻璃视觉。

---

## 1. 目标与非目标

### 1.1 目标

1. 含 skill、prompt 或 extension 的包可以安装。只含 theme 的包继续不能安装。
2. 安装后包出现在已安装列表，默认启用。详情和已安装列表显示该包带来的 skill、prompt、工具和命令。
3. 已启用 skill 继续按现有规则进入对话：`/skill:名称` 和 `read_skill`。
4. 已启用 prompt 继续出现在输入框 `/` 命令中。
5. 已启用扩展注册的工具进入本轮对话工具列表；模型调用时走现有权限确认，并出现工具卡。
6. 已启用扩展注册的命令出现在输入框 `/` 列表中；发送后由 Server 执行命令处理函数，结果出现在当前对话。
7. 停用后，该包的 skill、prompt、工具和命令都不再进入对话。
8. 卸载后对应资源消失，磁盘目录删除。卸载后可以再次安装同一包。
9. 现有布局、系统标题栏、`data-*` 冒烟选择器、权限确认流程保持不变。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 完整 Pi 扩展兼容 | 本产品是 Electron 工作台，没有 Pi TUI。本轮只接通工具和命令 |
| 应用 theme | theme 面向 Pi TUI |
| 引入 `pi-coding-agent` | 会带入命令行产品层和 `~/.pi` 约定 |
| 扩展独立进程 | 隔离更强，但本轮先在 Server 进程内加载，并用权限确认和按包失败隔离兜底 |
| 执行 npm 生命周期脚本 | 避免在本机跑包脚本。依赖安装使用 `--ignore-scripts` |
| 保证所有公开扩展都能跑通 | 依赖 Pi 命令行专有接口的包会装上并显示加载警告 |

### 1.3 成功判据

在现有桌面工作台中：能安装一个 skill 包、一个 prompt 包和一个会注册工具与命令的扩展包；市场能看到这些资源；对话能使用对应 skill、prompt、工具和命令；停用后这些资源不再可用；卸载后列表和对话中消失；再安装后重新可用；只含 theme 的包仍不能安装；现有单测继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 可安装范围 | skill、prompt、extension，以及未标注类型但包内确有这三类资源之一的包 |
| 不可安装 | 只含 theme 的包 |
| 扩展加载 | Server 提供兼容接口，用 jiti 加载扩展入口 |
| 生效范围 | 扩展注册的工具可被模型调用；注册的命令出现在输入框并可执行 |
| 桌面契约 | 继续只走 HTTP/WS |
| 安装目录 | 继续 `~/.agent2026/packages/`，不写 `~/.pi` |
| 依赖 | 解压后如有运行时依赖，执行 `npm install --omit=dev --ignore-scripts` |
| 加载失败 | 包保持已安装，警告显示在市场；其它包不受影响 |
| 工具权限 | 扩展工具走现有权限闸门。`default` 模式下，非只读工具需要用户确认 |
| 新安装默认状态 | `enabled: true` |

---

## 3. 使用方式

工具市场默认「可安装」包含 skill、prompt、extension，以及未标注类型的包。主题筛选仍可浏览，安装按钮不可用。

安装确认：

- 不含 extension 的包，继续提示第三方 skill 会指导模型，请核对该包来源。
- 含 extension，或类型未标注的包，提示该包会在本机执行代码，请核对该包来源后再安装。

安装成功后：

- 包出现在右侧已安装列表，状态为已启用。
- 详情显示版本、skill、prompt、工具、命令，以及用法说明。
- 已启用 skill 的用法仍是 `/skill:名称`。
- 已启用 prompt 和扩展命令的用法是 `/名称`。
- 已启用工具的用法说明写明：对话中模型可调用这些工具，执行前按当前权限设置确认。

停用、启用、卸载、更新沿用现有按钮。卸载后，同一包可以再次安装。

---

## 4. 架构

```text
工具市场 / 输入框
    │  HTTP：现有 /packages/* 、/skills 、/prompts
    │        GET /commands
    │        POST /packages/commands
    │  WS：现有 run | steer | follow_up | continue
    ▼
packages/server
    │  解压到 ~/.agent2026/packages/npm/<name>/<version>/
    │  如有依赖：npm install --omit=dev --ignore-scripts
    │  发现 skill、prompt、extension 入口
    │  加载已启用扩展，收集工具和命令
    ▼
对话装配
    系统提示追加 available_skills
    工具列表追加 read_skill 与已启用扩展工具
    用户消息展开 /skill: 与 prompt
    扩展命令由 POST /packages/commands 执行，不送进模型
```

- Renderer 不 import Pi，也不请求 npm。
- 安装先写入临时目录。发现到至少一个可用 skill、prompt 或扩展入口后，才移入正式目录并写账本。
- 扩展加载失败不回滚安装。
- 测试把包根目录指到临时路径，不碰真实 `~/.agent2026`。

---

## 5. 契约

### 5.1 目录判定

`installable` 的新规则：

- `types` 为空，或含 `skill`、`prompt`、`extension` 之一：可安装。
- `types` 非空，且只含 `theme`：不可安装，`installBlockReason` 为「主题包目前不能安装」。
- 同时含 theme 与 skill / prompt / extension 的包可以安装。theme 本身不加载。

默认 `GET /packages/catalog?installable=1` 按上述规则过滤。

### 5.2 已安装包

在现有 `InstalledPackage` 上增加：

```ts
type InstalledTool = {
  name: string;
  description: string;
  packageName: string;
};

type InstalledCommand = {
  name: string;
  description: string;
  packageName: string;
};

type InstalledPackage = {
  name: string;
  version: string;
  enabled: boolean;
  installedAt: string;
  skills: InstalledSkill[];
  prompts: InstalledPrompt[];
  tools: InstalledTool[];
  commands: InstalledCommand[];
  warnings: string[];
  missing?: boolean;
};
```

- `GET /packages/installed` 返回上述字段。停用或加载失败的包，`tools` 与 `commands` 为空数组，警告保留。
- `GET /commands` 只返回当前已启用扩展中的命令。
- `POST /packages/commands` 请求体为 `{ name, args, sessionId? }`，成功返回 `{ text, notices }`。
- 现有 install / enable / disable / uninstall / update 请求体仍是 `{ name }`。

### 5.3 安装落盘

目录布局不变：

```text
~/.agent2026/packages/installed.json
~/.agent2026/packages/catalog-cache.json
~/.agent2026/packages/npm/<name>/<version>/
```

安装步骤：

1. 校验包名，确认它在当前目录中且可安装，解析并钉住版本，校验 tarball。
2. 下载并解压到临时目录。体积上限保持 20 MiB。拒绝绝对路径和 `..` 穿越。
3. 读取临时目录中的 `package.json`。若 `dependencies` 或 `optionalDependencies` 非空，在该临时目录执行 `npm install --omit=dev --ignore-scripts`。不跑 `preinstall` / `install` / `postinstall`。
4. 按现有规则发现 skill 和 prompt。
5. 发现扩展入口，规则见第 6 节。
6. 至少保留一个可用 skill、prompt 或扩展入口，否则删除临时目录并返回错误。
7. 移入正式目录，写入账本，默认启用。
8. 依赖安装失败时，安装仍算成功，错误写入该包 `warnings`，并且不加载该包扩展。
9. 依赖可用时加载该包扩展。扩展加载失败时，安装仍算成功，错误写入该包 `warnings`。

---

## 6. 扩展发现与加载

### 6.1 入口发现

按以下顺序，路径必须落在该包目录内：

1. `package.json` 的 `pi.extensions`。支持相对路径和现有 glob 规则。
2. 否则扫描 `extensions/`：直接的 `*.ts` / `*.js`，子目录中的 `index.ts` / `index.js`，以及子目录 `package.json` 里声明的 `pi.extensions`。只看一层子目录。
3. 否则，若包被标注为 extension，且包根目录存在 `index.ts` 或 `index.js`，使用该文件。

没有发现入口，且包内也没有可用 skill 或 prompt 时，安装失败。

### 6.2 兼容接口

Server 新增本地模块，供扩展导入：

- `@earendil-works/pi-coding-agent`
- `@mariozechner/pi-coding-agent`

用 jiti 加载入口文件。扩展默认导出函数，同步或异步都可以。加载单个入口超过 10 秒则失败。

本轮实现：

- `registerTool`
- `registerCommand`
- `on`：允许注册。Server 在扩展加载完成后，对已加载扩展派发一次 `session_start`；其它事件若当前运行时没有对应时机，忽略该次回调。
- `ctx.ui.notify`：命令执行期间收集为 `notices`；其它时候写入该包警告或服务日志。
- `ctx.ui.confirm`：命令执行期间，通过现有询问通道等待用户确认；没有可用会话时返回 false。

本轮记警告并空操作：

- `registerShortcut`、`registerFlag`
- 工具和命令的终端渲染
- `ctx.ui.setStatus`、`setWidget`、`setTitle`、`custom`、编辑器访问

工具名与 builtin、MCP、`read_skill`、其它已启用扩展冲突时，跳过后来的工具并记警告。  
命令名与 `compact`、`help`、`skill:` 前缀、已启用 prompt、其它已启用扩展命令冲突时，跳过后来的命令并记警告。

### 6.3 工具接入对话

扩展工具转换成现有 `AgentTool`：

- `name`、`label`、`description` 取注册信息。
- `parameters` 若已是 JSON Schema 对象则直接使用；否则在能转换时转成 JSON Schema，不能转换则跳过该工具并记警告。
- `execute` 调用扩展处理函数，把返回的 `content` 交给模型。

每轮 `assembleRuntime` 追加上当前已启用扩展工具。扩展工具不在只读自动允许名单中。`default` 权限模式下，调用前弹出确认卡。工具卡和 Trace 显示完整工具名。

停用、卸载或重新加载后，下一轮对话使用新的工具快照。

### 6.4 命令接入输入框

输入框 `/` 列表在现有 skill、prompt、`/compact`、`/help` 之外，合并 `GET /commands`。

用户发送 `/名称` 或 `/名称 参数` 时：

- 若名称是已启用扩展命令，桌面调用 `POST /packages/commands`，不把该文本当作普通用户消息发给模型。
- 返回的 `text` 和 `notices` 追加到当前会话的消息列表，作为一条本地说明。这次执行不创建模型 run。
- 没有选中会话时，先创建会话再执行命令。
- 找不到命令时，保持现有 prompt / skill 展开逻辑。

`/help` 在已有 skill 说明之外，列出已启用的扩展命令。

### 6.5 生命周期

- Server 启动时，加载所有已启用且目录存在的扩展。
- 安装、启用、停用、卸载、更新后，重新加载扩展索引。
- 停用或卸载时，先从工具和命令索引中移除该包，再删文件。
- 一个扩展抛错，只影响该包，其它已启用包继续可用。

---

## 7. 失败处理

| 情况 | 处理 |
|------|------|
| 包名不合法、目录中不存在、已安装再装 | 沿用现有 400 / 404 / 409 |
| 只含 theme | 400，说明主题包目前不能安装 |
| 下载、校验、解压失败 | 安装失败，不写账本 |
| 依赖安装失败 | 包装上，警告可见，扩展工具和命令不出现 |
| 扩展入口加载失败或超时 | 包装上，警告可见，该包其它 skill / prompt 仍可用 |
| 工具或命令重名 | 跳过冲突项，警告可见 |
| 安装目录缺失 | 标记 `missing`，对话不加载其资源 |
| 命令执行抛错 | 返回错误信息，对话显示失败原因 |
| 卸载后再装 | 允许。按一次新安装处理 |

---

## 8. 界面

- 市场标题改为说明：可安装技能、提示词和扩展；主题可以浏览。
- 列表中，扩展包不再显示「仅可浏览」。
- 详情和已安装列表增加「工具」和「命令」两行；没有则不显示。
- 已启用扩展显示用法说明。
- 加载警告继续显示在已安装项下方。
- 保留现有 `data-package-market`、`data-package-search`、`data-package-item`、`data-package-install`、`data-package-installed`。

---

## 9. 测试与验收

自动化：

- 目录：extension 可安装；theme-only 不可安装；skill / prompt 规则保持。
- 安装：含扩展入口的假包可以安装；theme-only 失败；没有 skill、prompt、扩展入口的包失败。
- 加载：假扩展注册一个工具和一个命令后，`GET /packages/installed`、`GET /commands` 能看到它们；停用后消失；再启用后恢复。
- 对话：装配后的工具列表包含该扩展工具；`POST /packages/commands` 能执行命令并返回文本。
- 卸载后再安装同一假包成功。
- 加载失败的假扩展不会让安装接口失败，警告可见。
- 现有 skill / prompt 测试继续通过。

手工：

- 在桌面市场安装一个 skill 包，确认已安装列表和 `/skill:` 可用。
- 安装一个会注册工具和命令的扩展包，确认市场显示工具和命令，输入框能看到命令，执行后对话里有结果。
- 停用、卸载、再安装各做一次。
- 打开一个 theme-only 包，确认仍不能安装。

---

## 10. 实现边界

- 不把 Pi 原始事件透传给桌面。
- 不默认打开 `bash` / `edit` / `write`。
- 扩展工具如果自己读工作区以外的文件、跑命令或访问网络，仍受该工具自身代码影响；产品侧用安装确认和调用前权限确认降低风险。
- 本轮验收用仓库内假扩展包覆盖主路径。公开市场上的具体扩展，能加载就显示并可用，不能加载就显示警告。
