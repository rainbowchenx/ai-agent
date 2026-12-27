# Youth Usability UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把桌面端难用的数字输入和下拉换成滑块、分段控件和开关，并整理工作台、设置、记忆空态与未开放页。

**Architecture:** 只改 `apps/desktop`。新增本地 `Slider` 与 `SegmentedControl`，配置读写和思考强度发送仍走现有 store。液态玻璃 token 不动，现有 `data-*` 冒烟选择器保留。

**Tech Stack:** Electron 38、React 19、现有 Radix、`@radix-ui/react-slider`、Vitest、Playwright Electron。

## Global Constraints

- 保留液态玻璃分层、系统标题栏、权限确认语义。
- 不换整库组件，不改 `packages/server`、`packages/shared`。
- 现有 `data-*` 选择器不得改名或删除。
- 思考强度仍为 `off / minimal / low / medium / high / xhigh / max`。
- 最大轮次范围 `1–50`；最大工具调用默认滑块范围 `1–100`，旧值大于 100 时上限扩到该值。
- 打开「不限制」保存 `null`；关闭后默认 `20`。
- 用户未要求时不要 `git commit`。

---

### Task 1: Lock thinking-level and max-tool-calls helpers in tests

**Files:**
- Modify: `apps/desktop/src/lib/thinking-level.ts`
- Create: `apps/desktop/src/lib/thinking-level.test.ts`
- Create: `apps/desktop/src/lib/max-tool-calls.ts`
- Create: `apps/desktop/src/lib/max-tool-calls.test.ts`

**Interfaces:**
- Consumes: `ThinkingLevel` from `@agent2026/shared`
- Produces:
  - `thinkingLevelIndex(level: ThinkingLevel): number`
  - `thinkingLevelFromIndex(index: number): ThinkingLevel`
  - `thinkingLevelLabel(level: ThinkingLevel): string`
  - `parseMaxToolCalls(raw: string): number | null`
  - `maxToolCallsSliderMax(value: number | null): number`
  - `DEFAULT_MAX_TOOL_CALLS = 20`

- [ ] **Step 1: Write the failing tests**

`apps/desktop/src/lib/thinking-level.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  thinkingLevelFromIndex,
  thinkingLevelIndex,
  thinkingLevelLabel,
} from "./thinking-level";

describe("thinking level slider mapping", () => {
  it("maps the seven levels onto slider indexes", () => {
    expect(thinkingLevelIndex("off")).toBe(0);
    expect(thinkingLevelIndex("max")).toBe(6);
    expect(thinkingLevelFromIndex(3)).toBe("medium");
    expect(thinkingLevelFromIndex(99)).toBe("max");
    expect(thinkingLevelFromIndex(-1)).toBe("off");
  });

  it("returns the Chinese label for the current level", () => {
    expect(thinkingLevelLabel("medium")).toBe("中");
    expect(thinkingLevelLabel("off")).toBe("关闭");
  });
});
```

`apps/desktop/src/lib/max-tool-calls.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_TOOL_CALLS,
  maxToolCallsSliderMax,
  parseMaxToolCalls,
} from "./max-tool-calls";

describe("max tool calls slider mapping", () => {
  it("treats blank input as unlimited", () => {
    expect(parseMaxToolCalls("")).toBeNull();
    expect(parseMaxToolCalls("  ")).toBeNull();
  });

  it("parses a positive integer and falls back to the default", () => {
    expect(parseMaxToolCalls("12")).toBe(12);
    expect(parseMaxToolCalls("nope")).toBe(DEFAULT_MAX_TOOL_CALLS);
  });

  it("keeps the slider max at 100 unless a saved value is larger", () => {
    expect(maxToolCallsSliderMax(null)).toBe(100);
    expect(maxToolCallsSliderMax(40)).toBe(100);
    expect(maxToolCallsSliderMax(140)).toBe(140);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @agent2026/desktop test -- src/lib/thinking-level.test.ts src/lib/max-tool-calls.test.ts`

Expected: FAIL because the new helpers are not exported yet.

- [ ] **Step 3: Write minimal implementations**

Add to `thinking-level.ts`:

```ts
export function thinkingLevelIndex(level: ThinkingLevel): number {
  const index = THINKING_LEVEL_OPTIONS.findIndex((option) => option.value === level);
  return index >= 0 ? index : 0;
}

export function thinkingLevelFromIndex(index: number): ThinkingLevel {
  if (index <= 0) {
    return "off";
  }
  const last = THINKING_LEVEL_OPTIONS.length - 1;
  return THINKING_LEVEL_OPTIONS[Math.min(index, last)]?.value ?? "max";
}

export function thinkingLevelLabel(level: ThinkingLevel): string {
  return (
    THINKING_LEVEL_OPTIONS.find((option) => option.value === level)?.label ?? "关闭"
  );
}
```

Create `max-tool-calls.ts`:

```ts
export const DEFAULT_MAX_TOOL_CALLS = 20;
export const DEFAULT_MAX_TOOL_CALLS_SLIDER_MAX = 100;

export function parseMaxToolCalls(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return DEFAULT_MAX_TOOL_CALLS;
  }
  return parsed;
}

export function maxToolCallsSliderMax(value: number | null): number {
  if (value != null && value > DEFAULT_MAX_TOOL_CALLS_SLIDER_MAX) {
    return value;
  }
  return DEFAULT_MAX_TOOL_CALLS_SLIDER_MAX;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @agent2026/desktop test -- src/lib/thinking-level.test.ts src/lib/max-tool-calls.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

Skip. User has not asked for a commit.

---

### Task 2: Add Slider and SegmentedControl primitives

**Files:**
- Modify: `apps/desktop/package.json`
- Create: `apps/desktop/src/components/ui/slider.tsx`
- Create: `apps/desktop/src/components/ui/segmented-control.tsx`
- Modify: `apps/desktop/src/styles.css`
- Test: `apps/desktop/src/lib/thinking-level.test.ts`

**Interfaces:**
- Consumes: Radix Slider Root/Track/Range/Thumb
- Produces:
  - `Slider({ id?, min, max, step?, value, onValueChange, disabled?, "aria-label"?, "aria-valuetext"? })`
  - `SegmentedControl({ value, options, onValueChange, ariaLabel })` where each option may carry `data-*` via `optionProps`

- [ ] **Step 1: Install `@radix-ui/react-slider`**

Run: `pnpm --filter @agent2026/desktop add @radix-ui/react-slider`

- [ ] **Step 2: Implement Slider and SegmentedControl**

`Slider` wraps Radix, uses a single thumb, and forwards `id`. Keyboard support comes from Radix.

`SegmentedControl` renders a `role="tablist"`-like group of buttons with `aria-pressed`. Callers pass extra button props so `data-view-chat` and `data-view-result` stay on the buttons.

- [ ] **Step 3: Add glass styles for slider and segmented control**

Add `.ui-slider`, `.ui-slider-track`, `.ui-slider-range`, `.ui-slider-thumb`, `.segmented-control`, `.segmented-control-item` to `styles.css`. Thumb and selected segment use L2 glass tokens. Keep focus rings visible.

- [ ] **Step 4: Commit**

Skip.

---

### Task 3: Replace thinking level and numeric settings with sliders

**Files:**
- Modify: `apps/desktop/src/components/chat/workbench.tsx`
- Modify: `apps/desktop/src/components/settings/settings-page.tsx`
- Modify: `apps/desktop/src/components/settings/mcp-settings-panel.tsx`
- Modify: `apps/desktop/src/components/settings/memory-settings-panel.tsx`
- Test: source assertions in `apps/desktop/src/components/chat/workbench-ui.test.ts`

**Interfaces:**
- Consumes: `Slider`, `Toggle`, thinking-level helpers, max-tool-calls helpers
- Produces: workbench `data-thinking-level` wrapping the slider; settings `#thinking-level`, `#max-turns`, `#max-tool-calls`

- [ ] **Step 1: Write a failing source test**

Create `apps/desktop/src/components/chat/workbench-ui.test.ts` asserting `workbench.tsx` contains `data-thinking-level` and `Slider`, and no longer uses `GlassSelect` for thinking level.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop test -- src/components/chat/workbench-ui.test.ts`

Expected: FAIL

- [ ] **Step 3: Wire sliders and toggles**

Workbench topbar thinking control becomes a compact slider plus current Chinese label.

Settings Agent section:
- builtin tools use `Toggle`
- `#max-turns` is a slider 1–50 with visible number
- `#max-tool-calls` has unlimited `Toggle`; when unlimited, slider disabled and helper text says 当前不限制工具次数
- `#thinking-level` is the 7-step slider

MCP and memory switches switch from hidden checkbox to `Toggle`.

Appearance: remove the dummy save button and disabled font select; show 「字体：即将开放」.

Advanced: replace disabled developer-mode switch with 「开发者模式即将开放」.

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @agent2026/desktop test -- src/components/chat/workbench-ui.test.ts src/lib/thinking-level.test.ts src/lib/max-tool-calls.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

Skip.

---

### Task 4: Restyle workbench empty states, composer, and coming-soon pages

**Files:**
- Modify: `apps/desktop/src/stores/ui-store.ts`
- Modify: `apps/desktop/src/App.tsx`
- Modify: `apps/desktop/src/components/layout/app-shell.tsx`
- Create: `apps/desktop/src/components/layout/coming-soon-page.tsx`
- Modify: `apps/desktop/src/components/chat/session-list.tsx`
- Modify: `apps/desktop/src/components/chat/chat-pane.tsx`
- Modify: `apps/desktop/src/components/chat/composer.tsx`
- Modify: `apps/desktop/src/components/memory/memory-browser-page.tsx`
- Modify: `apps/desktop/src/styles.css`
- Test: `apps/desktop/src/components/chat/composer.test.ts`

**Interfaces:**
- Consumes: `AppView` including `tools | history | help`
- Produces: coming-soon page with `data-coming-soon` and a back-to-workbench button; composer icon buttons keep old `data-*`

- [ ] **Step 1: Extend composer tests for icon labels**

Add assertions that `composer.tsx` still contains `data-composer-attach`, `data-composer-pick-files`, `data-stop-run`, and that attach/pick buttons have `aria-label`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop test -- src/components/chat/composer.test.ts`

Expected: FAIL on missing `aria-label`

- [ ] **Step 3: Implement page changes**

- Enable the three unfinished nav items and route them to `ComingSoonPage`.
- Session list empty copy: 「新建会话就能开始」.
- Chat header meta stays, visually secondary. Chat/result uses `SegmentedControl`.
- Unselected session empty copy stays actionable.
- Composer attach/pick become icon buttons with `aria-label="附图"` and `aria-label="选文件"`. Stop stays in DOM, disabled when idle.
- Memory unavailable empty title: 「记忆系统暂不可用」. When browsing with no selection, keep a prompt to pick an item from the left.

- [ ] **Step 4: Run desktop unit tests**

Run: `pnpm --filter @agent2026/desktop test`

Expected: PASS

- [ ] **Step 5: Commit**

Skip.

---

### Task 5: Verify unit tests, smoke, and the running desktop app

**Files:**
- Test: `apps/desktop/src/**/*.test.ts`
- Test: `apps/desktop/e2e/workbench.smoke.spec.ts`

- [ ] **Step 1: Run unit tests**

Run: `pnpm test`

Expected: PASS

- [ ] **Step 2: Run Electron smoke**

Run: `pnpm --filter @agent2026/desktop test:e2e`

Expected: PASS, including `[data-thinking-level]`.

- [ ] **Step 3: Check the running desktop app**

If `pnpm dev:desktop` is already running, rely on Vite HMR. Confirm workbench sliders, settings Agent sliders, memory empty state, and a coming-soon nav page. Check light and dark.

- [ ] **Step 4: Commit**

Skip.
