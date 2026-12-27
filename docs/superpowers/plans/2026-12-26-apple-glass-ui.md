# Apple Glass UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `apps/desktop` 做成 macOS 桌面风格的克制毛玻璃界面，窗口底板走系统 Mica / Vibrancy，并保证浅色、深色与回退路径都可读。

**Architecture:** 主进程用纯函数解析窗口材质并创建窗口；preload 暴露材质探测与 `nativeTheme` 同步。渲染进程用 `data-window-material` 切换 L0，CSS token 驱动 L1/L2/L3。布局、`data-*` 冒烟选择器与业务协议保持不变。

**Tech Stack:** Electron 38、React 19、Tailwind 4、现有 Radix 原语、vitest、Playwright Electron。

## Global Constraints

- 风格是 macOS 桌面，不是 iOS 26 液态玻璃；不引入新组件库。
- 保留系统标题栏；不设 `frame: false`，不设 `titleBarStyle: "hidden"`。
- Windows 仅在 `win32` 且 `os.release()` build `>= 22621` 时使用 `backgroundMaterial: "mica"` 与 `backgroundColor: "#00000000"`；禁止同时设置 `transparent: true`。
- macOS 使用 `vibrancy: "under-window"`、`visualEffectState: "followWindow"`、`backgroundColor: "#00000000"`。
- 对话正文、代码、输入框、设置表单保持 L3 偏实心底。
- 现有工作台、设置、记忆页的 `data-*` 冒烟选择器不得改名或删除。
- 不改 `packages/server`、`packages/shared` 协议。
- 默认主题维持深色，可切浅色 / 跟随系统。
- 用户未要求时不要 `git commit`。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `apps/desktop/electron/main/window-material.ts` | 解析 `mica` / `vibrancy` / `none`，生成窗口 chrome 选项 |
| `apps/desktop/electron/main/window-material.test.ts` | 材质选择与 Windows 禁 `transparent` 单测 |
| `apps/desktop/electron/main/index.ts` | 创建窗口时应用材质；注册 IPC；启动时同步默认深色 `nativeTheme` |
| `apps/desktop/electron/preload/index.ts` | 暴露 `getWindowMaterial()`、`setNativeTheme()` |
| `apps/desktop/electron/preload/index.d.ts` | 同步类型 |
| `apps/desktop/index.html` | 初始 `data-window-material="none"` |
| `apps/desktop/src/stores/ui-store.ts` | hydrate 材质标记；主题变化时调用 `setNativeTheme` |
| `apps/desktop/src/styles.css` | 玻璃 token、四层材质、页面映射、无障碍回退、权限卡 token 化 |
| `apps/desktop/src/styles.glass.test.ts` | 断言 token、回退选择器与无障碍媒体查询存在 |
| `apps/desktop/src/components/ui/dialog.tsx` | 对话框改为 L2 |
| `apps/desktop/src/components/ui/sheet.tsx` | 抽屉改为 L2 |
| `apps/desktop/src/components/ui/input.tsx` | 输入改为 L3 |
| `apps/desktop/src/App.tsx` | 启动时 hydrate 窗口材质 |
| `apps/desktop/e2e/workbench.smoke.spec.ts` | 启动后断言 `data-window-material` 已写入 |

---

### Task 1: 窗口材质解析

**Files:**
- Create: `apps/desktop/electron/main/window-material.ts`
- Test: `apps/desktop/electron/main/window-material.test.ts`

**Interfaces:**
- Consumes: `process.platform` 字符串、`os.release()` 字符串
- Produces:
  - `export type WindowMaterial = "mica" | "vibrancy" | "none"`
  - `export function parseWindowsBuild(release: string): number`
  - `export function resolveWindowMaterial(input: { platform: NodeJS.Platform; release: string }): WindowMaterial`
  - `export type WindowChromeOptions = { backgroundColor?: string; backgroundMaterial?: "mica"; vibrancy?: "under-window"; visualEffectState?: "followWindow" }`
  - `export function windowChromeOptions(material: WindowMaterial): WindowChromeOptions`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import {
  parseWindowsBuild,
  resolveWindowMaterial,
  windowChromeOptions,
} from "./window-material.js";

describe("parseWindowsBuild", () => {
  it("reads the third os.release segment", () => {
    expect(parseWindowsBuild("10.0.26200")).toBe(26200);
  });

  it("returns 0 when the build segment is missing", () => {
    expect(parseWindowsBuild("10.0")).toBe(0);
  });
});

describe("resolveWindowMaterial", () => {
  it("returns mica on Windows 11 22H2+", () => {
    expect(
      resolveWindowMaterial({ platform: "win32", release: "10.0.22621" }),
    ).toBe("mica");
    expect(
      resolveWindowMaterial({ platform: "win32", release: "10.0.26200" }),
    ).toBe("mica");
  });

  it("returns none on Windows 10 and early Windows 11", () => {
    expect(
      resolveWindowMaterial({ platform: "win32", release: "10.0.19045" }),
    ).toBe("none");
    expect(
      resolveWindowMaterial({ platform: "win32", release: "10.0.22000" }),
    ).toBe("none");
  });

  it("returns vibrancy on macOS", () => {
    expect(
      resolveWindowMaterial({ platform: "darwin", release: "24.0.0" }),
    ).toBe("vibrancy");
  });

  it("returns none on Linux", () => {
    expect(
      resolveWindowMaterial({ platform: "linux", release: "6.8.0" }),
    ).toBe("none");
  });
});

describe("windowChromeOptions", () => {
  it("enables mica without transparent true", () => {
    const options = windowChromeOptions("mica");
    expect(options).toEqual({
      backgroundMaterial: "mica",
      backgroundColor: "#00000000",
    });
    expect("transparent" in options).toBe(false);
  });

  it("enables macOS under-window vibrancy", () => {
    expect(windowChromeOptions("vibrancy")).toEqual({
      vibrancy: "under-window",
      visualEffectState: "followWindow",
      backgroundColor: "#00000000",
    });
  });

  it("returns no chrome overrides when material is none", () => {
    expect(windowChromeOptions("none")).toEqual({});
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop test electron/main/window-material.test.ts`

Expected: FAIL，模块 `./window-material.js` 不存在。

- [ ] **Step 3: Write minimal implementation**

```ts
export type WindowMaterial = "mica" | "vibrancy" | "none";

export type WindowChromeOptions = {
  backgroundColor?: string;
  backgroundMaterial?: "mica";
  vibrancy?: "under-window";
  visualEffectState?: "followWindow";
};

const WINDOWS_MICA_MIN_BUILD = 22621;

export function parseWindowsBuild(release: string): number {
  const build = Number(release.split(".")[2] ?? "0");
  return Number.isFinite(build) ? build : 0;
}

export function resolveWindowMaterial(input: {
  platform: NodeJS.Platform;
  release: string;
}): WindowMaterial {
  if (input.platform === "darwin") {
    return "vibrancy";
  }
  if (
    input.platform === "win32" &&
    parseWindowsBuild(input.release) >= WINDOWS_MICA_MIN_BUILD
  ) {
    return "mica";
  }
  return "none";
}

export function windowChromeOptions(
  material: WindowMaterial,
): WindowChromeOptions {
  if (material === "mica") {
    return {
      backgroundMaterial: "mica",
      backgroundColor: "#00000000",
    };
  }
  if (material === "vibrancy") {
    return {
      vibrancy: "under-window",
      visualEffectState: "followWindow",
      backgroundColor: "#00000000",
    };
  }
  return {};
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/desktop test electron/main/window-material.test.ts`

Expected: PASS

---

### Task 2: 主进程窗口、IPC 与 preload

**Files:**
- Modify: `apps/desktop/electron/main/index.ts`
- Modify: `apps/desktop/electron/preload/index.ts`
- Modify: `apps/desktop/electron/preload/index.d.ts`

**Interfaces:**
- Consumes: `resolveWindowMaterial`、`windowChromeOptions`、`WindowMaterial`
- Produces:
  - IPC `window:getMaterial` → `WindowMaterial`
  - IPC `window:setTheme` 接受 `"light" | "dark" | "system"`
  - `window.agentDesktop.getWindowMaterial(): Promise<WindowMaterial>`
  - `window.agentDesktop.setNativeTheme(mode: "light" | "dark" | "system"): Promise<void>`

- [ ] **Step 1: Extend preload API types and implementation**

`apps/desktop/electron/preload/index.d.ts`:

```ts
export type WindowMaterial = "mica" | "vibrancy" | "none";
export type NativeThemeMode = "light" | "dark" | "system";

export type AgentDesktopApi = {
  getServerBaseUrl: () => Promise<string>;
  getWindowMaterial: () => Promise<WindowMaterial>;
  setNativeTheme: (mode: NativeThemeMode) => Promise<void>;
};

declare global {
  interface Window {
    agentDesktop: AgentDesktopApi;
  }
}

export {};
```

`apps/desktop/electron/preload/index.ts`:

```ts
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("agentDesktop", {
  getServerBaseUrl: (): Promise<string> => ipcRenderer.invoke("server:getBaseUrl"),
  getWindowMaterial: (): Promise<"mica" | "vibrancy" | "none"> =>
    ipcRenderer.invoke("window:getMaterial"),
  setNativeTheme: (mode: "light" | "dark" | "system"): Promise<void> =>
    ipcRenderer.invoke("window:setTheme", mode),
});
```

- [ ] **Step 2: Apply material in createWindow and register IPC**

在 `apps/desktop/electron/main/index.ts`：

1. 增加 `import { release } from "node:os"`、`nativeTheme`、以及 `window-material` 导出。
2. 模块级保存 `let windowMaterial: WindowMaterial = "none"`。
3. `createWindow()` 先 `resolveWindowMaterial({ platform: process.platform, release: release() })`，展开 `windowChromeOptions(material)`。若 `new BrowserWindow` 因材质选项抛错，捕获后改用 `none` 再创建一次。
4. `app.whenReady()` 里先 `nativeTheme.themeSource = "dark"`，再注册：

```ts
ipcMain.handle("window:getMaterial", () => windowMaterial);
ipcMain.handle("window:setTheme", (_event, mode: unknown) => {
  if (mode === "light" || mode === "dark" || mode === "system") {
    nativeTheme.themeSource = mode;
  }
});
```

5. 保持现有 preload、宽高、标题栏与加载 URL 逻辑不变。

- [ ] **Step 3: Typecheck main/preload**

Run: `pnpm --filter @agent2026/desktop exec tsc -p tsconfig.node.json --noEmit`

Expected: 无新增错误。

---

### Task 3: 渲染进程材质标记与主题同步

**Files:**
- Modify: `apps/desktop/index.html`
- Modify: `apps/desktop/src/stores/ui-store.ts`
- Modify: `apps/desktop/src/App.tsx`

**Interfaces:**
- Consumes: `window.agentDesktop.getWindowMaterial()`、`window.agentDesktop.setNativeTheme()`
- Produces: `hydrateWindowChrome: () => Promise<void>`；`document.documentElement.dataset.windowMaterial` 为 `mica` | `vibrancy` | `none`

- [ ] **Step 1: Default html marker**

把 `apps/desktop/index.html` 的 `<html>` 改为：

```html
<html lang="zh-CN" class="dark" data-theme="dark" data-window-material="none">
```

- [ ] **Step 2: Sync theme and material from ui-store**

在 `ui-store.ts`：

```ts
export type WindowMaterial = "mica" | "vibrancy" | "none";

function applyWindowMaterial(material: WindowMaterial): void {
  document.documentElement.dataset.windowMaterial = material;
}

async function syncNativeTheme(mode: ThemeMode): Promise<void> {
  if (window.agentDesktop?.setNativeTheme) {
    await window.agentDesktop.setNativeTheme(mode);
  }
}

async function hydrateWindowMaterial(): Promise<void> {
  try {
    const material = window.agentDesktop?.getWindowMaterial
      ? await window.agentDesktop.getWindowMaterial()
      : "none";
    applyWindowMaterial(material);
  } catch {
    applyWindowMaterial("none");
  }
}
```

`setTheme` 先 `applyTheme(theme)`，再 `void syncNativeTheme(theme).then(() => applyTheme(theme))`，保证 `system` 模式在 `nativeTheme` 复位后重新读取 `prefers-color-scheme`。

store 增加：

```ts
hydrateWindowChrome: () => Promise<void>;
```

实现：

```ts
hydrateWindowChrome: async () => {
  const theme = useUiStore.getState().theme;
  await syncNativeTheme(theme);
  applyTheme(theme);
  await hydrateWindowMaterial();
},
```

`hydrateTheme` 保持读取 localStorage 并 `applyTheme`。

- [ ] **Step 3: Call hydrate from App**

`App.tsx` 在现有 `useEffect` 中增加：

```ts
const hydrateWindowChrome = useUiStore((s) => s.hydrateWindowChrome);
useEffect(() => {
  hydrateTheme();
  void hydrateWindowChrome();
  void init();
}, [hydrateTheme, hydrateWindowChrome, init]);
```

---

### Task 4: 玻璃 token、页面映射与无障碍回退

**Files:**
- Modify: `apps/desktop/src/styles.css`
- Modify: `apps/desktop/src/components/ui/dialog.tsx`
- Modify: `apps/desktop/src/components/ui/sheet.tsx`
- Modify: `apps/desktop/src/components/ui/input.tsx`
- Test: `apps/desktop/src/styles.glass.test.ts`

**Interfaces:**
- Consumes: `--glass-*`、`--content-bg`、`--window-fallback-bg`、`data-window-material`
- Produces: L1 壳层、L2 浮层、L3 内容实底；`prefers-reduced-transparency` / `prefers-contrast: more` / `prefers-reduced-motion` 回退

- [ ] **Step 1: Write the failing CSS contract test**

```ts
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "styles.css"),
  "utf8",
);

describe("apple glass styles", () => {
  it("defines shared glass tokens", () => {
    for (const token of [
      "--glass-blur",
      "--glass-saturate",
      "--glass-bg",
      "--glass-bg-strong",
      "--glass-border",
      "--glass-highlight",
      "--glass-shadow",
      "--content-bg",
      "--window-fallback-bg",
    ]) {
      expect(css).toContain(token);
    }
  });

  it("falls back to solid window chrome when material is none", () => {
    expect(css).toContain('html[data-window-material="none"]');
    expect(css).toContain("--window-fallback-bg");
  });

  it("disables blur when the user prefers reduced transparency", () => {
    expect(css).toContain("prefers-reduced-transparency: reduce");
    expect(css).toContain("backdrop-filter: none");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop test src/styles.glass.test.ts`

Expected: FAIL，缺少 `--glass-blur` 等 token。

- [ ] **Step 3: Add tokens and layer rules in styles.css**

在 `:root` 增加浅色玻璃 token，在 `.dark` 覆盖深色值。建议值：

```css
--glass-blur: 24px;
--glass-saturate: 180%;
--glass-bg: color-mix(in srgb, #ffffff 62%, transparent);
--glass-bg-strong: color-mix(in srgb, #ffffff 84%, transparent);
--glass-border: rgba(255, 255, 255, 0.46);
--glass-highlight: rgba(255, 255, 255, 0.58);
--glass-shadow: 0 16px 40px rgba(15, 23, 42, 0.14);
--content-bg: color-mix(in srgb, #ffffff 92%, transparent);
--window-fallback-bg: var(--background);
```

深色：

```css
--glass-bg: color-mix(in srgb, #1c1c1e 58%, transparent);
--glass-bg-strong: color-mix(in srgb, #1c1c1e 86%, transparent);
--glass-border: rgba(255, 255, 255, 0.12);
--glass-highlight: rgba(255, 255, 255, 0.08);
--glass-shadow: 0 18px 44px rgba(0, 0, 0, 0.42);
--content-bg: color-mix(in srgb, #1c1c1e 92%, transparent);
```

字体回退链改为：

```css
--font-sans: "DM Sans", "Segoe UI Variable", "SF Pro Text", ui-sans-serif, system-ui, sans-serif;
```

材质可用时：

```css
html[data-window-material="mica"],
html[data-window-material="vibrancy"],
html[data-window-material="mica"] body,
html[data-window-material="vibrancy"] body,
html[data-window-material="mica"] #root,
html[data-window-material="vibrancy"] #root,
html[data-window-material="mica"] .app-shell,
html[data-window-material="vibrancy"] .app-shell {
  background: transparent;
}
```

材质不可用时：

```css
html[data-window-material="none"],
html[data-window-material="none"] body,
html[data-window-material="none"] #root,
html[data-window-material="none"] .app-shell {
  background: var(--window-fallback-bg);
}
```

L1 应用于 `.sidebar`、`.topbar`、`.panel`、`.settings-sidebar`、`.section-card`、`.memory-browser-toolbar`、`.memory-browser-tree`：半透明 `--glass-bg`、`backdrop-filter: saturate(var(--glass-saturate)) blur(var(--glass-blur))`、`border-color: var(--glass-border)`、内侧高光。`.memory-browser` 与 `.content` 背景透明。工作台网格加 `gap: 8px; padding: 8px`，面板加圆角。

`.nav-item.active` 改为：

```css
background: color-mix(in srgb, var(--primary) 16%, transparent);
color: var(--primary);
```

L3：`.text-input`、`.textarea`、`.select`、`[data-composer-input]`、`[data-slot="input"]`、`.memory-browser-content`、工具卡继续用 `--content-bg` 或现有 `--card` 的高不透明版本。`[data-composer]` 用 `--glass-bg-strong`，不再二次 `backdrop-filter`。助手气泡改为 `--content-bg`。

权限卡把写死的 `#1c1c1e` / `#3a3a3c` / `#f5f5f7` / `#000` 改为 `--content-bg`、`--border`、`--foreground`。

无障碍：

```css
@media (prefers-reduced-transparency: reduce) {
  html, body, #root, .app-shell {
    background: var(--window-fallback-bg);
  }
  .sidebar, .topbar, .panel, .settings-sidebar, .section-card,
  .memory-browser-toolbar, .memory-browser-tree,
  [data-slot="dialog-content"], [data-slot="sheet-content"] {
    background: var(--card);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}

@media (prefers-contrast: more) {
  .sidebar, .topbar, .panel, .section-card, .memory-browser-tree {
    background: var(--card);
    border-color: var(--foreground);
    backdrop-filter: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nav-item, .btn, .trace-toggle, .settings-sidebar-item, .theme-card {
    transition: none;
  }
}
```

- [ ] **Step 4: Point overlays and inputs at L2 / L3**

`dialog.tsx` 的 `DialogContent` 把 `bg-background` 换成 `glass-l2`。给 `.glass-l2` 写 L2 背景、边框、阴影与模糊。

`sheet.tsx` 同样把 `bg-background` 换成 `glass-l2`。

`input.tsx` 把 `bg-transparent` 换成 `bg-[var(--content-bg)]`。

- [ ] **Step 5: Run CSS contract test**

Run: `pnpm --filter @agent2026/desktop test src/styles.glass.test.ts`

Expected: PASS

---

### Task 5: 冒烟断言与回归

**Files:**
- Modify: `apps/desktop/e2e/workbench.smoke.spec.ts`

**Interfaces:**
- Consumes: 启动后的 Electron 窗口 `document.documentElement.dataset.windowMaterial`
- Produces: 材质标记属于 `mica` | `vibrancy` | `none`

- [ ] **Step 1: Add material marker assertion to the launch smoke**

在第一个 e2e 用例 `launches desktop, starts the local server, and opens settings` 开头增加：

```ts
const material = await window.evaluate(
  () => document.documentElement.dataset.windowMaterial,
);
expect(["mica", "vibrancy", "none"]).toContain(material);
```

- [ ] **Step 2: Run unit tests**

Run: `pnpm test`

Expected: 现有单测与新增材质 / CSS 测试全部通过。

- [ ] **Step 3: Run Electron smoke**

先确认 `9800` 未被占用。然后：

Run: `pnpm test:e2e`

Expected: 现有冒烟全部通过，包括启动、设置导航、新建会话、发送、`read_file`、`ask_all`、Trace、MCP、记忆页。

- [ ] **Step 4: Visual check on this Windows 11 machine**

Run: `pnpm dev:desktop`

核对：工作台 / 设置 / 记忆在深色与浅色下玻璃层次一致；Mica 能透出桌面；对话与表单文字清楚；新建会话对话框可读。

---

## Spec coverage

- 目标与四层材质：Task 4
- 系统窗口材质与禁止 `transparent: true`：Task 1–2
- preload 探测与 nativeTheme 同步：Task 2–3
- 页面映射与 `data-*` 保留：Task 4–5
- 回退与无障碍：Task 4
- 单测 / E2E / 手工检查：Task 1、4、5
- 权限卡写死深色：Task 4
