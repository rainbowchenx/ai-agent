# Pi 插件市场（工具市场）— 设计规格

**日期：** 2026-12-29  
**状态：** 已审阅，可实施  
**关联：**  
- `2026-12-25-pi-agent-kernel-design.md`（Desktop 只走 HTTP/WS；不把 `pi-coding-agent` 当主路径）  
- `2026-12-27-youth-usability-ui-design.md`（侧栏「工具市场」目前是即将开放页）  
- `2026-09-26-mcp-toolport-design.md`（通用 MCP 继续作为可执行扩展；本轮不做 extension 加载）  
- `2026-09-20-ask-all-permission-design.md`（权限确认卡与 `tool_start` 时机保持）

**范围说明：** Pi 已有公开包目录 [pi.dev/packages](https://pi.dev/packages)。目录数据来自 npm 上带 `pi-package` 关键字的包，包内可分发 extension、skill、prompt、theme。本产品当前只依赖 Pi 1.11 的 `pi-agent-core` / `pi-ai` / `pi-mcp` / `pi-schema`。本轮把现有「工具市场」做成该目录的桌面入口：浏览全部类型，只安装并加载 skill 与 prompt。桌面继续只通过现有 HTTP/WS 连接 Server。  
**不做：** 加载或执行 extension；应用 theme；git / 本地路径安装；项目级作用域；写入 `~/.pi`；引入 `pi-coding-agent`；运行包的 npm 生命周期脚本；自动更新已安装包；`bash` / `edit` / `write`；把 Pi 原始事件透传给桌面；改布局、系统标题栏和玻璃视觉。

---

## 1. 目标与非目标

### 1.1 目标

1. 侧栏「工具市场」展示 Pi 包目录，支持按包名、简介、作者搜索，并按 skill / prompt / extension / theme 筛选。
2. 只安装含 skill 或 prompt 的 npm 包，并钉住安装当时解析到的具体版本。
3. 只含 extension 或 theme、且不含 skill 与 prompt 的包可以浏览，安装按钮不可用。
4. 已安装包可以启用、停用、卸载。停用后，该包的 skill 与 prompt 不再进入对话和输入框。
5. 已启用 skill 按 Pi 的渐进加载：系统提示只列出名称和说明；模型用只读 `read_skill` 按需读取；用户可用 `/skill:名称` 强制加载。
6. 已启用 prompt 出现在输入框 `/` 命令中，发送后由 Server 展开为普通用户消息。
7. 现有布局、系统标题栏、`data-*` 冒烟选择器、权限确认流程保持不变。未安装 skill 时，`/help` 仍显示「没有已安装的 skill」。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 加载 extension | extension 是进进程的 TypeScript 模块，能注册工具和命令，超出本轮产品边界 |
| 应用 theme | theme 面向 Pi TUI，桌面工作台用不到 |
| git / 本地安装 | 第一刀只接 pi.dev 目录中的 npm 包 |
| 项目级 `.pi` 作用域 | 避免和本机 Pi CLI、工作区信任搅在一起 |
| 调用本机 `pi install` 或引入 `pi-coding-agent` | 会写 `~/.pi`，并带入 coding-agent 默认工具面 |
| 执行 npm 生命周期脚本 | 安装只解压 tarball，避免在本机跑包脚本 |
| 自动更新 | 已安装版本保持钉住，更新留给后续 |
| 放开工作区外的 `read_file` | skill 文件只通过 `read_skill` 读取 |

### 1.3 成功判据

在现有桌面工作台中：能打开工具市场并搜索 Pi 包；能安装一个含 skill 或 prompt 的 npm 包；对话能列出并按需读取该 skill；prompt 能作为 `/` 命令使用；仅含 extension 或 theme 的包不能安装；卸载后对应 skill 和 prompt 消失；现有单测与 Electron 冒烟继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 本轮范围 | 目录浏览 + 只安装并加载 skill / prompt；extension 与 theme 可见但不可启用 |
| 目录来源 | Server 查询 npm `keywords:pi-package`，与 pi.dev 画廊同源 |
| 安装来源 | 只装 npm，钉住安装时的具体版本 |
| 市场入口 | 现有侧栏「工具市场」 |
| Skill 加载 | 渐进加载 + `read_skill` + `/skill:名称` |
| 接入方式 | Server 自建目录、安装和加载；桌面不直接访问 npm，不调用 Pi CLI |
| 安装目录 | `~/.agent2026/packages/`，不写 `~/.pi` |
| 同时带 extension 的包 | 可以安装；只加载其中的 skill / prompt |
| 工具执行 | 继续 `sequential` |

---

## 3. 架构

```text
工具市场 / 输入框
    │  HTTP：GET /packages/catalog、GET /packages/installed
    │        POST /packages/install、POST /packages/enable
    │        POST /packages/disable、POST /packages/uninstall
    │        GET /skills、GET /prompts
    │  WS：现有 run | steer | follow_up | continue
    ▼
packages/server
    │  npm registry 搜索与 packument / tarball
    │  解压到 ~/.agent2026/packages/npm/<name>/<version>/
    │  发现 skill 与 prompt，写入 installed.json
    ▼
对话装配
    系统提示追加 available_skills
    工具列表在存在已启用 skill 时追加 read_skill
    用户消息在进入 Agent 前展开 /skill: 与 prompt
```

- Renderer 不 import Pi，也不请求 npm。
- 安装先写入临时目录，发现到至少一个可用 skill 或 prompt 后才移入正式目录并写账本。
- 工作区 `read_file` 继续只能读工作区。`read_skill` 只能读已启用 skill 目录内的文件。
- 测试把包根目录指到临时路径，不碰真实 `~/.agent2026`。

---

## 4. 契约

### 4.1 目录项

```ts
type PackageResourceType = "skill" | "prompt" | "extension" | "theme";

type CatalogPackage = {
  name: string;
  version: string;
  description: string;
  author: string;
  downloadsMonthly: number;
  updatedAt: string;
  types: PackageResourceType[];
  installable: boolean;
  installBlockReason?: string;
  installed?: { version: string; enabled: boolean };
};

type ListCatalogResponse = {
  items: CatalogPackage[];
  total: number;
  page: number;
  pageSize: number;
  fetchedAt: string;
  stale?: boolean;
};
```

`GET /packages/catalog?q=&type=&page=`：

- `page` 从 1 起，`pageSize` 固定 50。
- `q` 匹配包名、简介、作者，大小写不敏感。
- `type` 为 `skill` | `prompt` | `extension` | `theme` 之一；缺省表示全部。
- 类型先按 npm keywords 识别，规则与 pi.dev 画廊一致：`skill` / `pi-skill` / `skills`，`prompt` / `pi-prompt` / `prompts`，`extension` / `pi-extension` / `extensions`，`theme` / `pi-theme` / `themes`。
- `installable` 在目录阶段的判定：`types` 含 `skill` 或 `prompt`，或 `types` 为空。`types` 非空且不含 `skill` 与 `prompt` 时，`installable` 为 false，`installBlockReason` 为「本轮只安装含 skill 或 prompt 的包」。
- 已安装包在对应项目上带 `installed`。

Server 分页拉取 `https://registry.npmjs.org/-/v1/search?text=keywords:pi-package&size=250`，直到取完 `total`，写入目录缓存。缓存有效期 10 分钟。刷新失败且存在旧缓存时，返回旧数据并设 `stale: true`。

### 4.2 已安装包

```ts
type InstalledSkill = {
  name: string;
  description: string;
  packageName: string;
  disableModelInvocation: boolean;
};

type InstalledPrompt = {
  name: string;
  description: string;
  argumentHint?: string;
  packageName: string;
};

type InstalledPackage = {
  name: string;
  version: string;
  enabled: boolean;
  installedAt: string;
  skills: InstalledSkill[];
  prompts: InstalledPrompt[];
  warnings: string[];
};

type ListInstalledPackagesResponse = {
  packages: InstalledPackage[];
};

type InstallPackageRequest = {
  name: string;
};

type ListSkillsResponse = {
  skills: InstalledSkill[];
};

type ListPromptsResponse = {
  prompts: InstalledPrompt[];
};
```

- `POST /packages/install`、`POST /packages/enable`、`POST /packages/disable`、`POST /packages/uninstall` 的请求体都是 `{ name }`，以支持 `@scope/name`。
- 安装只接受当前目录缓存中的包。缓存缺失时先刷新目录；刷新失败则安装失败。目录判定为不可安装的包，Server 直接拒绝。
- `POST /packages/install` 向 npm 解析该包当前版本，钉住解析到的 `version`。
- `GET /skills` 与 `GET /prompts` 只返回当前已启用包中的项。
- 包名必须是合法 npm 名：可选 `@scope/`，其余为小写字母、数字、连字符、点、下划线。

### 4.3 安装落盘

```text
~/.agent2026/packages/installed.json
~/.agent2026/packages/catalog-cache.json
~/.agent2026/packages/npm/<name>/<version>/
```

作用域包的 `<name>` 存成 `@scope+name`，避免路径分隔符。账本以 npm 包名为准。

安装步骤：

1. 校验包名，确认它在当前目录缓存中且可安装，再读取 packument，取目标版本的 `dist.tarball`。若 packument 提供 `dist.integrity` 或 `dist.shasum`，下载后必须校验通过。
2. 下载 tarball。体积上限 20 MiB，超出则失败。
3. 解压到临时目录。拒绝绝对路径和 `..` 穿越条目。
4. 不执行 `npm install`，不跑 `preinstall` / `install` / `postinstall`。
5. 读取 `package.json`。若存在 `pi.skills` / `pi.prompts`，按这些相对路径和 glob 发现；否则扫描常规目录 `skills/`、`prompts/`。
6. Skill 只接受含 `SKILL.md` 的目录，可递归。Prompt 在常规目录下只接受直接子级 `.md`；清单可用 glob 指向其它相对路径。
7. 至少保留一个可用 skill 或 prompt，否则删除临时目录并返回错误。
8. 移入正式目录，写入账本。新安装的包默认 `enabled: true`。

发现规则：

- `SKILL.md` 必须有非空 `description`，最长 1024。`name` 取 frontmatter，缺省用目录名。名称规则与 Pi 相同：小写字母、数字、连字符，最长 64，无首尾或连续连字符。
- `disable-model-invocation: true` 的 skill 不进入系统提示，但仍可通过 `/skill:名称` 加载，并出现在 `GET /skills`。
- Prompt 的命令名取文件名去掉 `.md`。`description` 取 frontmatter，缺省用第一行非空文本。`argument-hint` 可选。
- `/compact`、`/help` 以及 `skill:` 前缀为保留名。冲突的 prompt 跳过并记入该包 `warnings`。
- 同名 skill 或 prompt：保留先安装包中的项，后到的同名项跳过并记警告。
- 损坏或缺少 description 的 skill 跳过并记警告。

### 4.4 对话工具与消息展开

`read_skill`：

```ts
{
  name: "read_skill";
  arguments: {
    skill: string;
    path?: string; // 相对该 skill 目录，默认 SKILL.md
  };
}
```

- 只允许读取已启用包中的 skill。
- 解析后的真实路径必须落在该 skill 目录内。
- 只读 UTF-8 文本，沿用现有工作区读取的体积上限。
- 仅当至少有一个已启用 skill 时，才把该工具加入本轮工具列表。

系统提示在存在对模型可见的已启用 skill 时追加：

```text
The following skills provide specialized instructions for specific tasks.
Use the read_skill tool to load a skill's file when the task matches its description.
Pass the skill name and a path relative to that skill directory.

<available_skills>
  <skill>
    <name>...</name>
    <description>...</description>
  </skill>
</available_skills>
```

`disable-model-invocation: true` 的 skill 不写入这一段。

用户消息展开，作用于 `run` / `steer` / `follow_up`：

- 整段匹配 `/skill:<name>` 或 `/skill:<name> <args>` 时，替换为该 skill 的 `SKILL.md` 正文；若有 `<args>`，追加为用户请求。skill 不存在或所属包已停用时，本次发送失败并返回明确错误。
- 整段匹配 `/<prompt>` 或 `/<prompt> <args>`，且该名是已启用 prompt 时，按 Pi 规则展开：`$1`、`$2`、`$@`、`$ARGUMENTS`、`${1:-default}`、`${@:-default}`、`${@:N}`、`${@:N:L}`。参数按空白切分，支持成对引号。
- `/compact` 与 `/help` 仍由桌面本地处理，不到达上述展开。
- 会话保存展开后的用户消息。

---

## 5. 界面

### 5.1 工具市场

- 保留 `data-nav="工具市场"`。`view === "tools"` 时渲染市场页，不再显示即将开放。
- 页面包含：搜索框、类型筛选、目录列表、详情、已安装列表。
- 新增选择器：`data-package-market`、`data-package-search`、`data-package-item`、`data-package-install`、`data-package-installed`。
- 安装前弹出确认：「第三方 skill 会指导模型，请核对该包来源后再安装。」
- 不可安装的包，安装按钮禁用，并显示 `installBlockReason`。
- 已安装区提供启用、停用、卸载。卸载前确认。
- 目录 `stale: true` 时提示目录可能不是最新。目录失败且无缓存时显示失败和重试。

### 5.2 输入框

- `/` 建议列表合并：`/compact`、`/help`、已启用 prompt 的 `/名称`、已启用 skill 的 `/skill:名称`。
- 选择 prompt 或 skill 命令时，把对应文本写入输入框，由用户确认后发送。
- 未安装任何已启用 skill 时，`/help` 与现有建议文案保持「没有已安装的 skill」。
- 存在已启用 skill 时，`/help` 改为列出可用的 `/skill:名称`，并继续说明 `/compact` 与 `/help`。
- `/skill:` 与 prompt 作为普通用户消息发给 Server，不走桌面本地命令处理。

---

## 6. 运行时行为

1. 打开工具市场时请求目录和已安装列表。
2. 安装、启停、卸载成功后刷新已安装列表；输入框在下次打开建议或发送 `/help` 时读取最新 `/skills` 与 `/prompts`。
3. 每次 `run` / `steer` / `follow_up` / `continue` 装配时，按当时已启用 skill 生成系统提示片段，并决定是否加入 `read_skill`。
4. 用户消息在写入会话、交给 Agent 之前完成 `/skill:` 与 prompt 展开。
5. 权限：把 `read_skill` 加入与 `read_file` 相同的只读集合。`default` 下自动允许；`ask_all` 下确认；`allowlist` 下仅当名单包含 `read_skill` 时允许。`tool_start` 仍只在允许后发出。
6. 模型不能通过工具安装、启停或卸载包。

---

## 7. 错误处理

| 情况 | 行为 |
|------|------|
| npm 目录刷新失败且有缓存 | 返回缓存，`stale: true` |
| npm 目录刷新失败且无缓存 | `GET /packages/catalog` 失败；市场页显示重试 |
| 包名非法，或不在当前目录中，或目录判定不可安装 | 安装失败，不写账本 |
| 目录不可用且无法确认该包在目录中 | 安装失败 |
| tarball 过大、校验失败或解压出现穿越路径 | 安装失败，删除临时目录 |
| 解压后没有可用 skill 或 prompt | 安装失败，说明本轮只安装含 skill 或 prompt 的包 |
| 包已安装 | 安装失败，提示先卸载再装；本轮不做覆盖升级 |
| 单个 skill 损坏 | 跳过该项并记警告，其余资源仍可用 |
| `read_skill` 指向未启用 skill 或越出目录 | 工具失败，不读文件 |
| `/skill:名称` 无法解析 | 本次发送失败，不启动或不继续该轮 |
| 已启用包在磁盘上缺失 | 该包视为不可用并记警告；市场页显示异常，对话不加载其资源 |

---

## 8. 测试与验收

### 8.1 自动化

- Server：keywords 类型识别；可安装判定；frontmatter 解析；skill 路径 jail；prompt 展开；系统提示片段；同名冲突保留先安装项。
- 路由：注入假 npm 响应和临时包根目录，覆盖目录缓存、安装成功、拒绝仅 extension 包、启停、卸载、已安装重复安装失败。
- 对话：展开 `/skill:` 后用户消息含 skill 正文；`read_skill` 不能越出 skill 目录；无已启用 skill 时工具列表不含 `read_skill`。
- Desktop：市场列表的可安装 / 已安装状态；命令合并；无 skill 时 `/help` 文案不变。
- 现有权限、停止、Trace、MCP、排队、模型能力、工具耗时测试继续通过。
- 新增冒烟：点击「工具市场」后出现 `data-package-market`；未安装 skill 时 `/` 建议仍含「没有已安装的 skill」。
- 自动化测试不访问真实 npm，不依赖真实 API Key。冒烟允许市场页在无网时显示失败或空目录，但页面本身必须打开。

### 8.2 手工

- 在可访问 npm 的环境打开工具市场，搜索并查看一个 skill 包和一个仅 extension 的包。
- 安装该 skill 包，确认对话能按需读取，输入框出现对应 `/skill:`。
- 若该包含 prompt，确认 `/` 命令能展开。
- 停用后 skill 与 prompt 从对话和输入框消失；再启用后恢复。
- 卸载后市场回到未安装状态。
- `ask_all` 下 `read_skill` 仍先出确认卡。

---

## 9. 实施边界

- 主要改动面：`packages/shared` 契约、`packages/server` 的目录 / 安装 / 发现 / 路由 / 运行装配 / 权限只读集合、`apps/desktop` 的工具市场页、输入框与 API。
- 不改 MCP 配置与工具命名，不改 OpenViking 记忆门面，不改窗口材质与玻璃视觉体系。
- 不把市场状态写入现有 `config.yaml`；安装账本单独放在 `~/.agent2026/packages/installed.json`。
- 用户未要求时不提交 git。
