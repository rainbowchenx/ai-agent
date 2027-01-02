# 市场确认、类型校正与扩展加载 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把扩展确认接到询问卡，打开详情和安装时按实际声明校正类型，并让更多公开扩展能加载出工具和命令。

**Architecture:** 详情和安装读取 packument 的 `pi` 声明校正类型。命令确认走 HTTP 挂起与轮询；工具确认走当前 run 的 `user_question`。扩展加载继续用 jiti 和本地兼容层，缺导出时用空实现兜底。

**Tech Stack:** Fastify、jiti、现有 React 工作台、Vitest。

**Spec:** `docs/superpowers/specs/2027-01-02-package-market-gaps-design.md`

## Global Constraints

- Desktop 只走 HTTP/WS，不直接访问 npm，不 import Pi。
- 不引入 `pi-coding-agent` 产品层，不写 `~/.pi`，不应用 theme，不绘制 Pi TUI。
- 测试使用临时包根目录和假 registry，不访问真实 npm，不碰真实 `~/.agent2026`。
- 保留 `data-package-market`、`data-package-item`、`data-package-install`、`data-ask-user-*`、`data-message-kind="ask_user"`。
- 用户未要求时不提交 git。
- Shell 是 PowerShell。命令之间用 `;`，不用 `&&`。
- 详情接口使用 `GET /packages/detail?name=`，因为 scoped 包名包含 `/`。

---

## File map

- Modify: `packages/shared/src/api.ts`, `packages/shared/src/index.ts`
- Modify: `packages/server/src/packages/catalog.ts`, `catalog.test.ts`
- Modify: `packages/server/src/packages/registry.ts`, `registry.test.ts`
- Modify: `packages/server/src/packages/store.ts`, `store.test.ts`
- Create: `packages/server/src/packages/confirm-broker.ts`, `confirm-broker.test.ts`
- Modify: `packages/server/src/packages/extension-api.ts`, `extension-loader.ts`, `extension-loader.test.ts`, `extension-tui-stub.ts`
- Modify: `packages/server/src/routes/packages.ts`, `packages.test.ts`
- Modify: `packages/server/src/app.ts`
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `apps/desktop/src/lib/api.ts`
- Modify: `apps/desktop/src/components/packages/package-market-page.tsx`
- Modify: `apps/desktop/src/components/chat/ask-user-card.tsx`, `composer.tsx`
- Modify: `apps/desktop/src/stores/session-store.ts`

---

### Task 1: 按 pi 声明校正类型

**Files:**
- Modify: `packages/server/src/packages/catalog.ts`
- Modify: `packages/server/src/packages/catalog.test.ts`

**Interfaces:**
- Produces: `typesFromPiManifest(pi: unknown): PackageResourceType[]`；`resolveCatalogTypes(input: { keywords?: string[]; pi?: unknown }): PackageResourceType[]`

- [ ] **Step 1: 写失败测试**

在 `catalog.test.ts` 增加：

```ts
it("prefers pi manifest types over keywords", () => {
  expect(
    resolveCatalogTypes({
      keywords: ["pi-package", "theme"],
      pi: { extensions: ["./index.ts"] },
    }),
  ).toEqual(["extension"]);
  expect(
    resolveCatalogTypes({
      keywords: ["pi-package", "prompt"],
      pi: { skills: ["./skills"] },
    }),
  ).toEqual(["skill"]);
  expect(
    resolveCatalogTypes({
      keywords: ["pi-package", "skill"],
    }),
  ).toEqual(["skill"]);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @agent2026/server exec vitest run src/packages/catalog.test.ts`

Expected: FAIL，`resolveCatalogTypes` 未定义。

- [ ] **Step 3: 实现校正函数**

```ts
function hasDeclaredResource(value: unknown): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  return Array.isArray(value) && value.some((item) => String(item).trim().length > 0);
}

export function typesFromPiManifest(pi: unknown): PackageResourceType[] {
  if (!pi || typeof pi !== "object") {
    return [];
  }
  const manifest = pi as {
    skills?: unknown;
    prompts?: unknown;
    extensions?: unknown;
    themes?: unknown;
  };
  const types: PackageResourceType[] = [];
  if (hasDeclaredResource(manifest.extensions)) types.push("extension");
  if (hasDeclaredResource(manifest.skills)) types.push("skill");
  if (hasDeclaredResource(manifest.themes)) types.push("theme");
  if (hasDeclaredResource(manifest.prompts)) types.push("prompt");
  return types;
}

export function resolveCatalogTypes(input: {
  keywords?: string[];
  pi?: unknown;
}): PackageResourceType[] {
  const fromPi = typesFromPiManifest(input.pi);
  return fromPi.length > 0 ? fromPi : typesFromKeywords(input.keywords);
}
```

- [ ] **Step 4: 再跑测试确认通过**

---

### Task 2: packument 返回 pi 声明

**Files:**
- Modify: `packages/server/src/packages/registry.ts`
- Modify: `packages/server/src/packages/registry.test.ts`
- Modify: `packages/server/src/packages/store.test.ts`
- Modify: `packages/server/src/routes/packages.test.ts`

**Interfaces:**
- Produces: `PackumentVersion.pi?: unknown`

- [ ] **Step 1: 写失败测试**

在 `registry.test.ts` 增加 getLatest 读取 `versions[latest].pi` 的测试。假 registry 的 `getLatest` 补上可选 `pi`。

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: getLatest 返回 pi**

从 latest 版本对象读取 `pi`，没有则省略。

- [ ] **Step 4: 再跑测试确认通过**

---

### Task 3: 详情接口与安装校正

**Files:**
- Modify: `packages/server/src/packages/store.ts`
- Modify: `packages/server/src/packages/store.test.ts`
- Modify: `packages/server/src/routes/packages.ts`
- Modify: `packages/server/src/routes/packages.test.ts`

**Interfaces:**
- Produces: `PackageStore.getCatalogPackage(name: string): Promise<CatalogPackage>`
- `GET /packages/detail?name=` 返回校正后的 `CatalogPackage`
- packument 失败时，若缓存里有该包，返回缓存项并带上调用方可识别的失败；路由在失败且无缓存时 404/503

- [ ] **Step 1: 写失败测试**

假包关键词只有 `theme`，`getLatest` 返回 `pi.extensions`，安装应成功。详情应返回 `extension` 且 `installable: true`。

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 实现 getCatalogPackage、install/update 校正、详情路由**

`requireCatalogPackage` 改为先 `getLatest`，用 `resolveCatalogTypes({ keywords, pi })` 计算类型。缓存项只提供作者、下载量和链接。

- [ ] **Step 4: 再跑测试确认通过**

---

### Task 4: 命令确认代理

**Files:**
- Create: `packages/server/src/packages/confirm-broker.ts`
- Create: `packages/server/src/packages/confirm-broker.test.ts`
- Modify: `packages/server/src/app.ts`
- Modify: `packages/server/src/routes/packages.ts`
- Modify: `packages/server/src/routes/packages.test.ts`
- Modify: `packages/shared/src/api.ts`
- Modify: `packages/shared/src/index.ts`

**Interfaces:**
- Produces:
  - `PackageConfirmBroker.wait({ sessionId, title, message }): Promise<boolean>`
  - `list(sessionId: string)`
  - `respond({ requestId, allow }): boolean`
  - `GET /packages/confirms?sessionId=`
  - `POST /packages/confirms` body `{ requestId, allow }`

- [ ] **Step 1: 写失败测试**

无 sessionId 时 confirm 立即 false。有 sessionId 时 list 能看到 pending，respond true 后 wait 得到 true。超时用可注入短 timeout。

路由测试：安装会调用 `ctx.ui.confirm` 的假扩展，先发命令请求，再 GET confirms，再 POST allow true，命令结果包含确认后的文本。

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 实现 broker、替换 app.ts 里永远返回 false 的 handler、加路由**

超时默认 300_000。没有 sessionId 返回 false。

- [ ] **Step 4: 再跑测试确认通过**

---

### Task 5: 工具确认走运行通道

**Files:**
- Modify: `packages/server/src/packages/store.ts`
- Modify: `packages/server/src/packages/extension-loader.ts`
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `packages/server/src/routes/runs.test.ts` 或新增针对包装函数的测试

**Interfaces:**
- 扩展工具 `execute` 需要能拿到当前 run 的 `sessionId`、`runId`、`onEvent`、`askUserBroker`
- 做法：`listAgentTools()` 仍返回工具；run 装配时把 confirm handler 换成当前 run 上下文。更简单的做法是 store 保存当前 run confirm 绑定：`bindRunConfirm(handler)` / `clearRunConfirm()`，run 开始时绑定，结束时清掉。同一时刻一个会话一个 run 的现有约束下可用。
- 工具 confirm 发出 `user_question`，options 为 `["是","否"]`。回答「是」为 true，其它为 false。
- run 停止时 `askUserBroker.cancelRun` 已会打断等待；confirm 捕获后返回 false。

- [ ] **Step 1: 写失败测试**

扩展工具 execute 调用 confirm 时，测试用假 onEvent 收到 `user_question`。respond 是 后结果为 true。

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 在 runs 装配期间绑定 run confirm，工具 ctx 带上 sessionId**

- [ ] **Step 4: 再跑测试确认通过**

---

### Task 6: 扩展常见导入空实现

**Files:**
- Modify: `packages/server/src/packages/extension-api.ts`
- Modify: `packages/server/src/packages/extension-tui-stub.ts`
- Modify: `packages/server/src/packages/extension-loader.ts`
- Modify: `packages/server/src/packages/extension-loader.test.ts`

- [ ] **Step 1: 写失败测试**

扩展导入 `getAgentDir`、`SessionManager`、`Box`、`Spacer`、`Key` 以及 `@earendil-works/pi-tui` 的未知导出后仍能 `registerCommand`。

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 用 Proxy 或补导出提供空实现；jiti alias 增加常见子路径**

- [ ] **Step 4: 再跑测试确认通过**

---

### Task 7: 桌面详情校正与命令确认卡

**Files:**
- Modify: `apps/desktop/src/lib/api.ts`
- Modify: `apps/desktop/src/components/packages/package-market-page.tsx`
- Modify: `apps/desktop/src/components/chat/composer.tsx`
- Modify: `apps/desktop/src/components/chat/ask-user-card.tsx`
- Modify: `apps/desktop/src/stores/session-store.ts`

- [ ] **Step 1: 增加 API**

`fetchPackageDetail(baseUrl, name)`  
`fetchPackageConfirms(baseUrl, sessionId)`  
`answerPackageConfirm(baseUrl, requestId, allow)`

- [ ] **Step 2: 市场点选后拉详情并更新选中项**

校正失败显示「类型可能不准」。

- [ ] **Step 3: 命令执行期间轮询 confirms，插入询问卡**

`answerAskUser` 在非 running 时，若 requestId 属于本地包确认，走 `POST /packages/confirms`。「是」为 true，「否」为 false。确认模式不显示自由输入框。

- [ ] **Step 4: 跑 desktop 测试**

Run: `pnpm --filter @agent2026/desktop test`

---

### Task 8: 回归与界面验收

- [ ] **Step 1: 跑 server 与 desktop 测试**

Run: `pnpm --filter @agent2026/server test; pnpm --filter @agent2026/desktop test`

- [ ] **Step 2: 启动桌面并在运行中的应用里核对**

打开误标包看详情；如有会确认的命令则核对询问卡；安装一个能加载的公开扩展，确认工具或命令出现。

---

## Self-review

- 确认卡、命令轮询、工具 run 通道：Task 4、5、7
- 类型校正与安装：Task 1、2、3、7
- 导入桩：Task 6
- 列表不全量重算：Task 3 只校正详情和安装
- 类型名统一：`resolveCatalogTypes`、`PackageConfirmBroker`、`GET /packages/detail`、`GET /packages/confirms`
