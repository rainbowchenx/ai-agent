# Liquid Glass UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把桌面端导航和控件升级为苹果分层的 `regular` 液态玻璃，内容层保持可读实心。

**Architecture:** 继续使用现有窗口材质和 `--glass-*` token。只改 `apps/desktop` 的 CSS 与玻璃样式测试。L1/L2 用更强模糊、透镜高光和内沿描边；L3 继续 `--content-bg`。

**Tech Stack:** Electron 38、React 19、Tailwind 4、现有 CSS、Vitest、Playwright Electron。

## Global Constraints

- 按苹果分层：液态玻璃只用于导航和控件；内容层用普通材质。
- 只用 `regular`，不用 `clear`。
- 不引入新组件库，不引入 WebGL / SVG 折射。
- 保留系统标题栏，以及 Windows Mica / macOS Vibrancy / none。
- 保留现有 `data-*` 冒烟选择器。
- 对话正文、代码、工具结果、输入框、设置表单保持 `--content-bg`。
- 用户未要求时不要 `git commit`。

---

### Task 1: Lock liquid-glass tokens and layering in tests

**Files:**
- Modify: `apps/desktop/src/styles.glass.test.ts`
- Test: `apps/desktop/src/styles.glass.test.ts`

**Interfaces:**
- Consumes: current CSS text from `apps/desktop/src/styles.css`
- Produces: failing assertions for `--glass-blur: 36px`, tokenized `backdrop-filter`, and L3 `--content-bg`

- [ ] **Step 1: Write the failing test**

Update `apps/desktop/src/styles.glass.test.ts`:

```ts
  it("defines liquid glass tokens for navigation and controls", () => {
    expect(css).toContain("--glass-blur: 36px");
    expect(css).toContain("--glass-saturate: 190%");
    expect(css).toContain("--glass-lens:");
  });

  it("keeps an unprefixed tokenized backdrop-filter for Chromium", () => {
    expect(css).toContain(
      "backdrop-filter: saturate(var(--glass-saturate)) blur(var(--glass-blur))",
    );
    expect(css).not.toContain("backdrop-filter: saturate(180%) blur(28px)");
  });

  it("keeps content surfaces on the solid content material", () => {
    expect(css).toContain("[data-composer-input]");
    expect(css).toMatch(
      /\[data-composer-input\][\s\S]*background: var\(--content-bg\)/,
    );
    expect(css).toMatch(
      /\[data-message-kind="assistant"\] > div[\s\S]*background: var\(--content-bg\)/,
    );
    expect(css).toMatch(
      /\.section-card,[\s\S]*background-color: var\(--content-bg\)/,
    );
  });
```

Keep the existing token, motion, menu, fallback, and reduced-transparency tests. Change the old Chromium test so it no longer requires `blur(28px)`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop test -- src/styles.glass.test.ts`

Expected: FAIL because `--glass-blur` is still `28px` and blur is still hardcoded.

- [ ] **Step 3: Commit**

Skip. User has not asked for a commit.

---

### Task 2: Upgrade CSS tokens and navigation/control glass

**Files:**
- Modify: `apps/desktop/src/styles.css`
- Test: `apps/desktop/src/styles.glass.test.ts`

**Interfaces:**
- Consumes: `--glass-*`, `--content-bg`, `--menu-bg`
- Produces: L1/L2 liquid glass using `saturate(var(--glass-saturate)) blur(var(--glass-blur))`

- [ ] **Step 1: Update light and dark tokens**

In `:root`:

```css
  --glass-blur: 36px;
  --glass-saturate: 190%;
  --glass-bg: rgba(255, 255, 255, 0.18);
  --glass-bg-strong: rgba(255, 255, 255, 0.42);
  --glass-highlight: rgba(255, 255, 255, 0.9);
  --glass-rim: rgba(255, 255, 255, 0.62);
  --glass-sheen:
    linear-gradient(180deg, rgba(255, 255, 255, 0.55) 0%, rgba(255, 255, 255, 0) 18%),
    linear-gradient(118deg, rgba(255, 255, 255, 0.28) 0%, rgba(255, 255, 255, 0) 22%);
  --glass-lens:
    radial-gradient(120% 80% at 50% -10%, rgba(255, 255, 255, 0.42) 0%, rgba(255, 255, 255, 0) 46%);
  --glass-shadow:
    0 0 0 0.5px rgba(16, 22, 40, 0.06),
    0 18px 40px -18px rgba(14, 24, 52, 0.22),
    0 2px 8px -4px rgba(14, 24, 52, 0.12);
```

In `.dark`:

```css
  --glass-bg: rgba(22, 30, 50, 0.34);
  --glass-bg-strong: rgba(30, 38, 62, 0.52);
  --glass-highlight: rgba(255, 255, 255, 0.34);
  --glass-rim: rgba(255, 255, 255, 0.16);
  --glass-sheen:
    linear-gradient(180deg, rgba(255, 255, 255, 0.2) 0%, rgba(255, 255, 255, 0) 18%),
    linear-gradient(118deg, rgba(255, 255, 255, 0.1) 0%, rgba(255, 255, 255, 0) 22%);
  --glass-lens:
    radial-gradient(120% 80% at 50% -10%, rgba(255, 255, 255, 0.16) 0%, rgba(255, 255, 255, 0) 46%);
```

Keep `--content-bg` near the current solid values.

- [ ] **Step 2: Point navigation and controls at the shared filter**

Replace hardcoded `backdrop-filter: saturate(180%) blur(28px)` and the 20px topbar/memory toolbar filters with:

```css
backdrop-filter: saturate(var(--glass-saturate)) blur(var(--glass-blur));
```

Apply to `.sidebar`, `.topbar`, `.panel`, `.settings-sidebar`, `.memory-browser-toolbar`, `.memory-browser-tree`, `.glass-l2`, dialog/sheet content, and `.glass-select-menu`.

Add `--glass-lens` to L1/L2 `background-image` stacks:

```css
background-image: var(--glass-lens), var(--glass-sheen);
```

Keep L3 selectors on `--content-bg`:

- `[data-composer-input]`, `[data-slot="input"]`, `.text-input`, `.textarea`
- `[data-message-kind="assistant"] > div`, `[data-tool-card]`
- `.section-card`, `.memory-browser-main`, `.memory-browser-empty`

`.permission-card` and report action buttons may use L2 glass; report body text stays readable.

- [ ] **Step 3: Add a short press highlight without looping motion**

```css
.btn-secondary:active,
.btn-primary:active,
.nav-item:active,
.trace-toggle:active,
[data-view-chat]:active,
[data-view-result]:active {
  box-shadow:
    inset 0 1px 0 var(--glass-highlight),
    inset 0 0 0 1px var(--glass-rim),
    0 0 0 3px color-mix(in srgb, var(--primary) 18%, transparent);
}
```

Do not add continuous flowing animation.

- [ ] **Step 4: Keep accessibility fallbacks covering the same selectors**

Extend the existing reduced-transparency and more-contrast blocks so new L1/L2 selectors still fall back to `--card` with `backdrop-filter: none`.

- [ ] **Step 5: Run glass tests**

Run: `pnpm --filter @agent2026/desktop test -- src/styles.glass.test.ts`

Expected: PASS

- [ ] **Step 6: Commit**

Skip. User has not asked for a commit.

---

### Task 3: Verify unit tests, smoke, and visual layers

**Files:**
- Test: `apps/desktop/src/styles.glass.test.ts`
- Test: `apps/desktop/e2e/workbench.smoke.spec.ts`

- [ ] **Step 1: Run unit tests**

Run: `pnpm test`

Expected: PASS

- [ ] **Step 2: Run Electron smoke**

Run: `pnpm --filter @agent2026/desktop test:e2e`

Expected: PASS, including existing `data-*` selectors and `data-window-material` matching `mica|vibrancy|none`.

- [ ] **Step 3: Check the three pages**

Open the desktop app if a window is available. Confirm:

- workbench nav, topbar, session list, composer shell read as floating glass
- message text, tool results, and inputs stay solid
- settings and memory follow the same split
- light and dark both remain readable

If Electron cannot be opened, record that visual check used tests only.

- [ ] **Step 4: Commit**

Skip. User has not asked for a commit.
