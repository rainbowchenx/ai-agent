# Pi 插件市场（工具市场）Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax.

**Goal:** 把侧栏「工具市场」做成 Pi npm 包目录；只安装并加载 skill / prompt；对话能渐进读取 skill，prompt 作为 `/` 命令展开。

**Architecture:** Server 查询 npm `keywords:pi-package`，下载 tarball 解压到包根目录，不跑生命周期脚本。桌面只走 HTTP。`read_skill` 只读已启用 skill。`/skill:` 与 prompt 在进入 Agent 前由 Server 展开。

**Tech Stack:** Fastify、Node zlib/crypto、现有 React 工作台、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-29-pi-package-marketplace-design.md`

## Global Constraints

- Desktop 只走 HTTP/WS，不直接访问 npm，不 import Pi。
- 不引入 `pi-coding-agent`，不写 `~/.pi`，不加载 extension / theme。
- 安装只接受当前目录缓存中的包；钉住解析到的具体版本。
- 测试使用临时包根目录和假 npm 响应，不访问真实 npm，不碰真实 `~/.agent2026`。
- 保留 `data-nav="工具市场"`；未安装 skill 时 `/help` 仍含「没有已安装的 skill」。
- 用户未要求时不提交 git。

---

## File map

- Modify: `packages/shared/src/api.ts`, `index.ts`
- Create: `packages/server/src/packages/paths.ts`, `catalog.ts` + test, `npm-name.ts`, `frontmatter.ts`, `discover.ts` + test, `tarball.ts` + test, `registry.ts`, `store.ts` + test, `expand-user-text.ts` + test, `skill-prompt.ts` + test, `read-skill-tool.ts` + test
- Create: `packages/server/src/routes/packages.ts` + test
- Modify: `packages/server/src/app.ts`, `assemble/runtime.ts` + test, `pi/permission-hook.ts` + test, `pi/paths.ts`, `pi/test-runtime.ts`, `routes/runs.ts`
- Create: `apps/desktop/src/components/packages/package-market-page.tsx`
- Modify: `apps/desktop/src/App.tsx`, `lib/api.ts`, `lib/composer-suggest.ts` + test, `components/chat/composer.tsx`, `styles` as needed, `e2e/workbench.smoke.spec.ts`

---

### Task 1: 共享契约

**Files:**
- Modify: `packages/shared/src/api.ts`, `packages/shared/src/index.ts`

**Produces:** `PackageResourceType`, `CatalogPackage`, `ListCatalogResponse`, `InstalledSkill`, `InstalledPrompt`, `InstalledPackage`, `ListInstalledPackagesResponse`, `InstallPackageRequest`, `ListSkillsResponse`, `ListPromptsResponse`

- [ ] 把规格 §4 的类型写入 `api.ts` 并导出。

### Task 2: 目录映射与可安装判定

**Files:**
- Create: `packages/server/src/packages/catalog.ts`, `catalog.test.ts`, `npm-name.ts`

**Produces:**
- `typesFromKeywords(keywords: string[]): PackageResourceType[]`
- `catalogInstallability(types: PackageResourceType[]): { installable: boolean; installBlockReason?: string }`
- `isValidNpmPackageName(name: string): boolean`
- `mapNpmSearchObject(...)` → `CatalogPackage`

- [ ] 测试：skill/prompt 可安装；仅 extension 不可安装；types 为空可安装；非法包名拒绝。

### Task 3: Skill / prompt 发现

**Files:**
- Create: `frontmatter.ts`, `discover.ts`, `discover.test.ts`

**Produces:**
- `discoverPackageResources(packageDir: string): { skills, prompts, warnings }`
- 常规目录与 `pi.skills` / `pi.prompts` 清单
- 损坏 skill 跳过；保留名 prompt 跳过

- [ ] 用临时目录写入 `SKILL.md` 与 prompt，断言发现结果。

### Task 4: tarball 解压与安装账本

**Files:**
- Create: `tarball.ts` + test, `paths.ts`, `store.ts` + test, `registry.ts`

**Produces:**
- `extractNpmTarball(buffer, destDir)`：gunzip + ustar，拒绝穿越路径
- `PackageStore`：list / install / enable / disable / uninstall
- `PackageRegistry`：fetch search / packument / tarball，可注入 `fetch`

- [ ] 测试：穿越条目失败；安装含 skill 的假包成功；仅 extension 失败且不写账本；重复安装失败；启停卸载。

### Task 5: HTTP 路由

**Files:**
- Create: `packages/server/src/routes/packages.ts` + test
- Modify: `app.ts`, `pi/paths.ts`, `pi/test-runtime.ts`

**Produces:** 规格中的 8 个 HTTP 端点。`createApp` 接受 `packagesRoot` 与注入的 registry。

- [ ] 路由测试覆盖目录、安装、拒绝仅 extension、启停、卸载。

### Task 6: 对话接入

**Files:**
- Create: `skill-prompt.ts` + test, `read-skill-tool.ts` + test, `expand-user-text.ts` + test
- Modify: `assemble/runtime.ts` + test, `permission-hook.ts` + test, `routes/runs.ts`

**Produces:**
- `formatSkillsForPrompt(skills)`
- `createReadSkillTool(store)`
- `expandUserText(text, store)`
- `read_skill` 进入只读自动允许集合

- [ ] 无已启用 skill 时工具列表不含 `read_skill`。
- [ ] `/skill:name` 展开为 SKILL.md 正文。
- [ ] prompt `$1` / `${1:-default}` 展开。
- [ ] `read_skill` 不能越出 skill 目录。

### Task 7: 工具市场页

**Files:**
- Create: `apps/desktop/src/components/packages/package-market-page.tsx`
- Modify: `App.tsx`, `lib/api.ts`, 样式

- [ ] `view === "tools"` 渲染 `data-package-market`。
- [ ] 搜索、筛选、安装确认、启停、卸载。

### Task 8: 输入框命令

**Files:**
- Modify: `composer-suggest.ts` + test, `composer.tsx`

- [ ] 合并 prompt 与 `/skill:名称`。
- [ ] 选择这些命令时写入输入框，不走本地 `/compact` `/help` 处理。
- [ ] 无 skill 时 help 文案不变。

### Task 9: 验证

- [ ] `pnpm --filter @agent2026/server test`
- [ ] `pnpm --filter @agent2026/desktop test`
- [ ] 相关 Electron 冒烟：打开工具市场；`/` 建议仍含「没有已安装的 skill」
- [ ] 不提交，除非用户要求
