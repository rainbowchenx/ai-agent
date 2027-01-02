# 市场插件安装与扩展生效 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让工具市场里的 skill、prompt、extension 都能安装、生效、显示、停用、卸载和再安装。

**Architecture:** Server 继续解压 npm tarball 到 `~/.agent2026/packages/`。扩展由 Server 用 jiti 和本地兼容接口加载，把 `registerTool` / `registerCommand` 接进现有对话装配和输入框。桌面只走 HTTP/WS。依赖安装使用 `npm install --omit=dev --ignore-scripts`。主题包继续不能安装。

**Tech Stack:** Fastify、jiti、现有 React 工作台、Vitest。

**Spec:** `docs/superpowers/specs/2027-01-02-package-plugin-install-design.md`

## Global Constraints

- Desktop 只走 HTTP/WS，不直接访问 npm，不 import Pi。
- 不引入 `pi-coding-agent` 产品层，不写 `~/.pi`，不调用本机 `pi install`。
- 不执行 npm 生命周期脚本。依赖安装只用 `npm install --omit=dev --ignore-scripts`。
- 不应用 theme。只含 theme 的包不能安装。
- 扩展工具走现有权限闸门。`default` 模式下，非只读工具需要用户确认。
- 测试使用临时包根目录和假 npm 响应，不访问真实 npm，不碰真实 `~/.agent2026`。
- 保留 `data-package-market`、`data-package-search`、`data-package-item`、`data-package-install`、`data-package-installed`。未安装 skill 时 `/help` 仍含「没有已安装的 skill」。
- 保留权限确认卡、系统标题栏和现有布局。
- 用户未要求时不提交 git。
- Shell 是 PowerShell。命令之间用 `;`，不用 `&&`。

---

## File map

- Modify: `packages/shared/src/api.ts`, `packages/shared/src/index.ts`
- Modify: `packages/server/src/packages/catalog.ts`, `catalog.test.ts`
- Modify: `packages/server/src/packages/discover.ts`, `discover.test.ts`
- Create: `packages/server/src/packages/extension-api.ts`, `extension-loader.ts`, `extension-loader.test.ts`, `install-deps.ts`
- Modify: `packages/server/src/packages/store.ts`, `store.test.ts`
- Modify: `packages/server/src/routes/packages.ts`, `packages.test.ts`
- Modify: `packages/server/src/assemble/runtime.ts`, `runtime.test.ts`
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `packages/server/package.json`
- Modify: `apps/desktop/src/lib/api.ts`, `lib/composer-suggest.ts`, `lib/composer-suggest.test.ts`
- Modify: `apps/desktop/src/components/packages/package-market-page.tsx`
- Modify: `apps/desktop/src/components/chat/composer.tsx`

---

### Task 1: 共享契约

**Files:**
- Modify: `packages/shared/src/api.ts`
- Modify: `packages/shared/src/index.ts`

**Interfaces:**
- Produces: `InstalledTool`, `InstalledCommand`, `ListCommandsResponse`, `RunPackageCommandRequest`, `RunPackageCommandResponse`；`InstalledPackage` 增加 `tools` 与 `commands`

- [ ] **Step 1: 写入类型并导出**

在 `packages/shared/src/api.ts` 的 `InstalledPrompt` 之后加入：

```ts
export type InstalledTool = {
  name: string;
  description: string;
  packageName: string;
};

export type InstalledCommand = {
  name: string;
  description: string;
  packageName: string;
};
```

把 `InstalledPackage` 改成：

```ts
export type InstalledPackage = {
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

在 `ListPromptsResponse` 之后加入：

```ts
export type ListCommandsResponse = {
  commands: InstalledCommand[];
};

export type RunPackageCommandRequest = {
  name: string;
  args?: string;
  sessionId?: string;
};

export type RunPackageCommandResponse = {
  text: string;
  notices: string[];
};
```

在 `packages/shared/src/index.ts` 同步导出这些类型。

- [ ] **Step 2: 确认类型能被现有包引用**

Run: `pnpm --filter @agent2026/shared exec tsc --noEmit --pretty false`

若该包没有单独 `tsc` 脚本，改跑：`pnpm --filter @agent2026/server exec tsc --noEmit --pretty false`

Expected: 此时 server 会因 `InstalledPackage` 缺字段而失败。这是下一步要修的信号，先记下失败文件。

---

### Task 2: 目录可安装判定

**Files:**
- Modify: `packages/server/src/packages/catalog.ts`
- Modify: `packages/server/src/packages/catalog.test.ts`
- Modify: `packages/server/src/packages/store.test.ts`
- Modify: `packages/server/src/routes/packages.test.ts`

**Interfaces:**
- Consumes: `PackageResourceType`
- Produces: `catalogInstallability(types)` 允许 extension；theme-only 返回「主题包目前不能安装」

- [ ] **Step 1: 先改测试**

把 `catalog.test.ts` 中 extension 断言改成：

```ts
expect(catalogInstallability(["extension"])).toEqual({ installable: true });
expect(catalogInstallability(["theme"])).toEqual({
  installable: false,
  installBlockReason: "主题包目前不能安装",
});
expect(catalogInstallability(["extension", "theme"])).toEqual({
  installable: true,
});
```

- [ ] **Step 2: 跑测试，确认失败**

Run: `pnpm --filter @agent2026/server exec vitest run src/packages/catalog.test.ts`

Expected: FAIL，extension 仍被判定为不可安装。

- [ ] **Step 3: 改判定**

把 `catalog.ts` 中的拦截文案和函数改成：

```ts
const INSTALL_BLOCK_REASON = "主题包目前不能安装";

export function catalogInstallability(types: PackageResourceType[]): {
  installable: boolean;
  installBlockReason?: string;
} {
  if (
    types.length === 0 ||
    types.includes("skill") ||
    types.includes("prompt") ||
    types.includes("extension")
  ) {
    return { installable: true };
  }
  return { installable: false, installBlockReason: INSTALL_BLOCK_REASON };
}
```

同步改 `store.ts`、`store.test.ts`、`routes/packages.test.ts` 里仍写着「本轮只安装含 skill 或 prompt 的包」或「extension-only 不可安装」的断言。扩展假包这一步可以继续用空的 `export default function () {}`；真正加载放到 Task 4 和 Task 5。目录测试先只断言 `ext-only` 的 `installable` 为 true。

- [ ] **Step 4: 再跑目录测试**

Run: `pnpm --filter @agent2026/server exec vitest run src/packages/catalog.test.ts`

Expected: PASS

---

### Task 3: 发现扩展入口

**Files:**
- Modify: `packages/server/src/packages/discover.ts`
- Modify: `packages/server/src/packages/discover.test.ts`

**Interfaces:**
- Produces: `discoverExtensionEntries(packageDir: string, typesHint?: PackageResourceType[]): Promise<{ entries: string[]; warnings: string[] }>`
- `DiscoverResult` 增加 `extensions: string[]`

- [ ] **Step 1: 写失败测试**

在 `discover.test.ts` 增加：

```ts
it("finds extension entries from the pi manifest and conventional folders", async () => {
  dir = await mkdtemp(join(tmpdir(), "agent2026-discover-ext-"));
  await mkdir(join(dir, "extensions"), { recursive: true });
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({
      name: "hello-ext",
      version: "1.0.0",
      pi: { extensions: ["./extensions/index.ts"] },
    }),
  );
  await writeFile(
    join(dir, "extensions", "index.ts"),
    "export default function () {}\n",
  );

  const found = await discoverPackageResources(dir, "hello-ext");
  expect(found.extensions.map((item) => item.replace(/\\/g, "/"))).toEqual([
    expect.stringContaining("extensions/index.ts"),
  ]);
});
```

- [ ] **Step 2: 跑测试，确认失败**

Run: `pnpm --filter @agent2026/server exec vitest run src/packages/discover.test.ts`

Expected: FAIL，`extensions` 还不存在。

- [ ] **Step 3: 实现发现**

在 `discover.ts`：

- `PiManifest` 增加 `extensions?: string[]`
- `DiscoverResult` 增加 `extensions: string[]`
- `discoverPackageResources` 返回发现到的入口绝对路径
- 发现顺序：
  1. `pi.extensions`
  2. 否则扫描 `extensions/` 的 `*.ts` / `*.js`、一层子目录的 `index.ts` / `index.js`、子目录 `package.json` 的 `pi.extensions`
  3. 否则若包根有 `index.ts` 或 `index.js`，先记下；是否采用由安装阶段根据目录类型决定
- 路径必须落在包目录内，越界路径记警告并忽略

根目录 `index.ts` 的采用条件放到 store：只有目录类型含 `extension`，或类型为空且没有 skill / prompt 时，才把根入口当作扩展。

- [ ] **Step 4: 再跑发现测试**

Run: `pnpm --filter @agent2026/server exec vitest run src/packages/discover.test.ts`

Expected: PASS

---

### Task 4: 兼容接口与扩展加载

**Files:**
- Modify: `packages/server/package.json`
- Create: `packages/server/src/packages/extension-api.ts`
- Create: `packages/server/src/packages/extension-loader.ts`
- Create: `packages/server/src/packages/extension-loader.test.ts`
- Create: `packages/server/src/packages/install-deps.ts`

**Interfaces:**
- Produces:
  - `createExtensionApi(host: ExtensionHost): ExtensionApi`
  - `loadPackageExtensions(options: { packageDir: string; packageName: string; entries: string[]; host: ExtensionHost }): Promise<LoadedPackageExtensions>`
  - `installPackageDependencies(packageDir: string): Promise<void>`
  - `LoadedPackageExtensions = { tools: LoadedTool[]; commands: LoadedCommand[]; warnings: string[]; dispose(): void }`

- [ ] **Step 1: 安装 jiti**

Run: `pnpm --filter @agent2026/server add jiti`

Expected: `packages/server/package.json` 出现 `jiti` 依赖。

- [ ] **Step 2: 写加载测试**

`extension-loader.test.ts` 在临时目录写入：

```ts
await writeFile(
  join(dir, "index.ts"),
  `
  import { defineTool } from "@earendil-works/pi-coding-agent";
  export default function (pi) {
    pi.registerTool(defineTool({
      name: "hello",
      label: "Hello",
      description: "Greet someone",
      parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      async execute(_id, params) {
        return { content: [{ type: "text", text: "Hello " + params.name }], details: {} };
      },
    }));
    pi.registerCommand("hello", {
      description: "Say hello",
      handler: async (args, ctx) => {
        ctx.ui.notify("Hello " + (args || "world"), "info");
      },
    });
  }
  `,
);
```

断言：

```ts
const loaded = await loadPackageExtensions({
  packageDir: dir,
  packageName: "hello-ext",
  entries: [join(dir, "index.ts")],
  host: { confirm: async () => true },
});
expect(loaded.tools.map((item) => item.name)).toEqual(["hello"]);
expect(loaded.commands.map((item) => item.name)).toEqual(["hello"]);
const ran = await loaded.commands[0]!.run("Ada", { sessionId: "s1" });
expect(ran.notices.join(" ")).toContain("Hello Ada");
```

再写一个会抛错的入口，断言 `loadPackageExtensions` 不抛到调用方，警告里包含失败原因。

- [ ] **Step 3: 跑测试，确认失败**

Run: `pnpm --filter @agent2026/server exec vitest run src/packages/extension-loader.test.ts`

Expected: FAIL，模块还不存在。

- [ ] **Step 4: 实现兼容接口**

`extension-api.ts` 导出扩展会用到的运行时函数：

```ts
export function defineTool<T>(tool: T): T {
  return tool;
}

export function isToolCallEventType(): boolean {
  return false;
}
```

`createExtensionApi` 返回：

- `registerTool(definition)`
- `registerCommand(name, definition)`
- `on(event, handler)`
- `registerShortcut` / `registerFlag`：记警告并空操作

命令上下文提供：

```ts
ctx.ui.notify(message: string, _level?: string): void
ctx.ui.confirm(title: string, message?: string): Promise<boolean>
ctx.ui.setStatus / setWidget / setTitle / custom：记警告并空操作
```

`install-deps.ts`：

```ts
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function installPackageDependencies(packageDir: string): Promise<void> {
  const raw = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
  };
  const names = [
    ...Object.keys(raw.dependencies ?? {}),
    ...Object.keys(raw.optionalDependencies ?? {}),
  ];
  if (names.length === 0) {
    return;
  }
  await execFileAsync(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["install", "--omit=dev", "--ignore-scripts"],
    { cwd: packageDir, timeout: 120_000 },
  );
}
```

`extension-loader.ts` 用 jiti 加载入口，并把下面两个名字解析到本地 `extension-api.ts`：

- `@earendil-works/pi-coding-agent`
- `@mariozechner/pi-coding-agent`

加载单个入口超过 10 秒则失败。默认导出必须是函数。加载完成后对该包派发一次 `session_start`。

- [ ] **Step 5: 再跑加载测试**

Run: `pnpm --filter @agent2026/server exec vitest run src/packages/extension-loader.test.ts`

Expected: PASS

---

### Task 5: 安装账本加载扩展

**Files:**
- Modify: `packages/server/src/packages/store.ts`
- Modify: `packages/server/src/packages/store.test.ts`

**Interfaces:**
- Consumes: `discoverPackageResources`, `loadPackageExtensions`, `installPackageDependencies`
- Produces:
  - `PackageStore.listEnabledTools(): InstalledTool[]`
  - `PackageStore.listEnabledCommands(): InstalledCommand[]`
  - `PackageStore.listAgentTools(): AgentTool[]`
  - `PackageStore.runCommand(name: string, args: string, sessionId?: string): Promise<{ text: string; notices: string[] }>`
  - `PackageStore.setConfirmHandler(handler: (sessionId: string | undefined, title: string, message?: string) => Promise<boolean>): void`

- [ ] **Step 1: 改 store 测试**

把原来的「拒绝 extension-only」改成安装成功。假扩展改成 Task 4 的 `hello` 工具和命令。新增断言：

```ts
const installed = await store.install("ext-only");
expect(installed.tools.map((item) => item.name)).toEqual(["hello"]);
expect(installed.commands.map((item) => item.name)).toEqual(["hello"]);
expect(store.listEnabledCommands().map((item) => item.name)).toEqual(["hello"]);
await store.setEnabled("ext-only", false);
expect(store.listEnabledCommands()).toEqual([]);
await store.setEnabled("ext-only", true);
expect(store.listEnabledTools()[0]?.name).toBe("hello");
await store.uninstall("ext-only");
await store.install("ext-only");
expect(store.listInstalled()[0]?.name).toBe("ext-only");
```

再加一个会抛错的扩展包：安装成功，`warnings` 非空，`tools` 为空。

theme-only 包继续安装失败。测试 catalog 增加 `theme-only`。

`PackageStore` 构造函数增加可选的 `installDeps`，测试传入 `async () => undefined`，避免真的跑 npm。

- [ ] **Step 2: 跑测试，确认失败**

Run: `pnpm --filter @agent2026/server exec vitest run src/packages/store.test.ts`

Expected: FAIL，扩展包仍被拒绝，或 `tools` 字段缺失。

- [ ] **Step 3: 改 store**

安装流程按规格：

1. 解压后调用 `installDeps(tempDir)`。失败则记下警告，并跳过扩展加载。
2. 发现 skill、prompt、扩展入口。
3. 三者都没有则失败，错误文案为「这个包里没有可安装的技能、提示词或扩展」。
4. 移入正式目录并写账本。
5. `rebuildIndexes` 时，对已启用包加载扩展，收集工具和命令。
6. 停用包的 `tools` 与 `commands` 写成空数组。
7. 工具名与 `read_file`、`list_dir`、`search_text`、`http_fetch`、`read_skill`、`ask_user` 以及已收录工具冲突时跳过。
8. 命令名与 `compact`、`help`、已启用 prompt、已收录命令冲突时跳过。

`listInstalled()` 必须带上 `tools` 和 `commands`。旧账本缺这两个字段时，读入后补成空数组，再在 `rebuildIndexes` 中重算。

- [ ] **Step 4: 再跑 store 测试**

Run: `pnpm --filter @agent2026/server exec vitest run src/packages/store.test.ts`

Expected: PASS

---

### Task 6: HTTP 契约与命令执行

**Files:**
- Modify: `packages/server/src/routes/packages.ts`
- Modify: `packages/server/src/routes/packages.test.ts`
- Modify: `packages/server/src/app.ts`

**Interfaces:**
- Consumes: `listEnabledCommands`, `runCommand`
- Produces: `GET /commands`，`POST /packages/commands`

- [ ] **Step 1: 改路由测试**

假 registry 增加可加载的 `ext-only`。断言：

```ts
expect(listed.items[1]?.installable).toBe(true);
const installedExt = await app.inject({
  method: "POST",
  url: "/packages/install",
  payload: { name: "ext-only" },
});
expect(installedExt.statusCode).toBe(200);
expect((await app.inject({ method: "GET", url: "/commands" })).json()).toMatchObject({
  commands: [{ name: "hello" }],
});
const ran = await app.inject({
  method: "POST",
  url: "/packages/commands",
  payload: { name: "hello", args: "Ada" },
});
expect(ran.statusCode).toBe(200);
expect(ran.json().notices.join(" ")).toContain("Hello Ada");
```

`installable=1` 的结果应包含 `pdf-pack` 和 `ext-only`。

- [ ] **Step 2: 跑测试，确认失败**

Run: `pnpm --filter @agent2026/server exec vitest run src/routes/packages.test.ts`

Expected: FAIL，`/commands` 还不存在。

- [ ] **Step 3: 实现路由**

`registerPackageRoutes` 增加：

```ts
app.get("/commands", async (): Promise<ListCommandsResponse> => ({
  commands: deps.store.listEnabledCommands(),
}));

app.post<{ Body: RunPackageCommandRequest }>(
  "/packages/commands",
  async (request, reply) => {
    try {
      return await deps.store.runCommand(
        String(request.body?.name ?? ""),
        String(request.body?.args ?? ""),
        request.body?.sessionId,
      );
    } catch (error) {
      return sendError(reply, error);
    }
  },
);
```

`runCommand` 找不到命令时返回 404，文案为「未找到已启用的命令：{name}」。

若请求带了 `sessionId`，`app.ts` 把命令结果追加进该会话：

```ts
await sessionStore.appendMessages(sessionId, [
  {
    role: "assistant",
    content: [text, ...notices].filter(Boolean).join("\n"),
  },
]);
```

没有 `sessionId` 时只返回 `{ text, notices }`。

`createApp` 给 store 注入 confirm：有 `sessionId` 时走现有询问通道；没有会话时 confirm 返回 false。

- [ ] **Step 4: 再跑路由测试**

Run: `pnpm --filter @agent2026/server exec vitest run src/routes/packages.test.ts`

Expected: PASS

---

### Task 7: 对话装配扩展工具

**Files:**
- Modify: `packages/server/src/assemble/runtime.ts`
- Modify: `packages/server/src/assemble/runtime.test.ts`
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `packages/server/src/packages/read-skill-tool.test.ts`

**Interfaces:**
- Consumes: `PackageStore.listAgentTools()`
- Produces: `assembleRuntime` 接受 `extraTools`，runs 把已启用扩展工具传入

- [ ] **Step 1: 写装配测试**

在 `runtime.test.ts` 增加：传入名为 `hello` 的 extra tool 后，`runtime.tools` 含 `hello`。

- [ ] **Step 2: 跑测试**

Run: `pnpm --filter @agent2026/server exec vitest run src/assemble/runtime.test.ts`

Expected: 若 `extraTools` 已存在，这一步可能直接通过。然后改 `runs.ts`，让每轮装配调用 `deps.packageStore?.listAgentTools() ?? []`。

- [ ] **Step 3: 接入 runs**

在 `buildRuntimeForSession` 中：

```ts
extraTools: deps.packageStore?.listAgentTools() ?? [],
```

扩展工具名不要加入 `AUTO_ALLOW_READ_TOOLS`。

- [ ] **Step 4: 跑相关测试**

Run: `pnpm --filter @agent2026/server exec vitest run src/assemble/runtime.test.ts src/packages/read-skill-tool.test.ts src/pi/permission-hook.test.ts`

Expected: PASS

---

### Task 8: 市场页显示工具和命令

**Files:**
- Modify: `apps/desktop/src/components/packages/package-market-page.tsx`

**Interfaces:**
- Consumes: `InstalledPackage.tools`、`InstalledPackage.commands`

- [ ] **Step 1: 更新文案和展示**

- 标题说明改为：默认可安装技能、提示词和扩展。主题可以浏览。
- 安装确认：若 `selected.types` 含 `extension` 或 `selected.types.length === 0`，提示「这个包会在本机执行代码，请核对该包来源后再安装。」否则保持现有 skill 提示。
- 详情和已安装列表在有数据时显示「工具：」和「命令：」。
- `usageHint` 增加工具说明：「对话中模型可调用这些工具，执行前按当前权限设置确认。」命令用法写成 `/名称`。
- 已安装回填 catalog 项时，带上 tools / commands 对应的类型信息；没有 skill / prompt 但有 tools 或 commands 时，不要把类型写成空。

- [ ] **Step 2: 跑桌面单测**

Run: `pnpm --filter @agent2026/desktop test`

Expected: PASS

---

### Task 9: 输入框命令

**Files:**
- Modify: `apps/desktop/src/lib/api.ts`
- Modify: `apps/desktop/src/lib/composer-suggest.ts`
- Modify: `apps/desktop/src/lib/composer-suggest.test.ts`
- Modify: `apps/desktop/src/components/chat/composer.tsx`

**Interfaces:**
- Consumes: `GET /commands`，`POST /packages/commands`
- Produces: `fetchCommands`，`runPackageCommand`；`mergeComposerCommands(skills, prompts, commands)`

- [ ] **Step 1: 改 composer 测试**

```ts
it("merges extension commands into slash commands", () => {
  const commands = mergeComposerCommands([], [], [
    { name: "hello", description: "Say hello", packageName: "hello-ext" },
  ]);
  expect(commands.map((item) => item.label)).toContain("/hello");
});
```

`composerHelpText` 增加可选的 commands 参数。没有 skill 时仍含「没有已安装的 skill」。有扩展命令时追加「已安装命令：/hello」。

- [ ] **Step 2: 跑测试，确认失败**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/lib/composer-suggest.test.ts`

Expected: FAIL，函数还不接受 commands。

- [ ] **Step 3: 实现 API 和输入框**

`api.ts`：

```ts
export async function fetchCommands(baseUrl: string): Promise<ListCommandsResponse> {
  const res = await apiFetch(`${baseUrl}/commands`);
  if (!res.ok) {
    throw new Error(`get commands ${res.status}`);
  }
  return (await res.json()) as ListCommandsResponse;
}

export async function runPackageCommand(
  baseUrl: string,
  body: RunPackageCommandRequest,
): Promise<RunPackageCommandResponse> {
  const res = await apiFetch(`${baseUrl}/packages/commands`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error ?? `run command ${res.status}`);
  }
  return (await res.json()) as RunPackageCommandResponse;
}
```

`composer.tsx` 打开 `/` 或 `/help` 时同时拉取 commands。发送 `/hello Ada` 时：

1. 若 `hello` 是已启用扩展命令，调用 `runPackageCommand`。
2. 没有选中会话时，先创建会话。
3. 成功后重新读取当前会话，让消息列表出现命令结果。
4. 清空输入框。
5. 不把该文本发给模型。

普通 prompt 和 `/skill:` 保持现有发送路径。

- [ ] **Step 4: 再跑桌面测试**

Run: `pnpm --filter @agent2026/desktop test`

Expected: PASS

---

### Task 10: 回归与界面验收

**Files:**
- Test only

- [ ] **Step 1: 跑 server 与 desktop 测试**

Run: `pnpm --filter @agent2026/server test; pnpm --filter @agent2026/desktop test`

Expected: PASS。若 `runs.test.ts` 因 Windows 临时目录 `ENOTEMPTY` 失败，单独重跑该文件。

- [ ] **Step 2: 重启桌面**

Server 改动后需要重启当前桌面进程，再打开工具市场。

- [ ] **Step 3: 在运行中的应用里核对**

- 默认「可安装」列表包含扩展包，扩展包可以点安装。
- 安装一个 skill 包，确认已安装列表和 `/skill:`。
- 安装一个能加载的扩展包，或在无法稳定加载公开扩展时，以市场警告和仓库测试为准；能加载时确认工具、命令出现在市场和输入框。
- 停用、卸载、再安装各做一次。
- 打开 theme-only 包，确认不能安装。

---

## Self-review

规格覆盖：

- 可安装范围、theme-only 拦截：Task 2、Task 5、Task 6
- 扩展发现与加载：Task 3、Task 4
- 依赖安装与失败保留警告：Task 4、Task 5
- 工具进入对话并走权限：Task 7
- 命令进入输入框并显示结果：Task 6、Task 9
- 市场显示工具和命令：Task 8
- 停用、卸载、再安装：Task 5、Task 6、Task 10
- 桌面只走 HTTP：Task 8、Task 9

类型一致性：全文使用 `InstalledTool`、`InstalledCommand`、`GET /commands`、`POST /packages/commands`、`listAgentTools()`、`runCommand()`。
