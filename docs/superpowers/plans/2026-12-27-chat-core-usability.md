# 对话主路径可用性 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让工作台对话主路径能看清助手 Markdown、看到运行中状态，并用手型光标和输入法安全的回车完成发送。

**Architecture:** 桌面端继续只渲染现有 run 投影。助手正文复用 `renderSafeMarkdown`。键盘、压缩可见性和运行提示抽成可单测的纯函数，再接到 Composer、ChatPane、SessionList。

**Tech Stack:** React 19、现有 `@agent2026/shared` Markdown 渲染、Vitest、Playwright Electron 冒烟。

## Global Constraints

- 桌面端只走 HTTP/WS。
- 不改系统标题栏。
- 不删除或改名现有 `data-*` 选择器，包括 `data-composer-input`、`data-composer-send`、`data-stop-run`、`data-compact-context`、`data-session-item`、`data-message-kind`。
- 对话头第一条 `.session-header span.font-mono` 必须继续包含 `· ${status}`，不得在它前面插入新的 `span.font-mono`。
- 不引入 `react-markdown` 或代码高亮库。
- 不渲染可点击外链。
- 用户消息保持纯文本。
- 压缩仍要求用户轮次 `> 4`，且未被锁定；只改入口可见性。
- PowerShell 下命令用 `;` 连接，不用 `&&`。
- 未经用户要求不提交。

---

### Task 1: 输入法安全的回车发送

**Files:**
- Create: `apps/desktop/src/lib/composer-enter.ts`
- Create: `apps/desktop/src/lib/composer-enter.test.ts`
- Modify: `apps/desktop/src/components/chat/composer.tsx`
- Modify: `apps/desktop/src/components/chat/composer.test.ts`

**Interfaces:**
- Produces: `shouldSendOnEnter(event: { key: string; shiftKey: boolean; keyCode?: number; nativeEvent?: { isComposing?: boolean } }): boolean`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { shouldSendOnEnter } from "./composer-enter";

describe("shouldSendOnEnter", () => {
  it("sends on plain Enter", () => {
    expect(shouldSendOnEnter({ key: "Enter", shiftKey: false })).toBe(true);
  });

  it("does not send on Shift+Enter", () => {
    expect(shouldSendOnEnter({ key: "Enter", shiftKey: true })).toBe(false);
  });

  it("does not send while IME is composing", () => {
    expect(
      shouldSendOnEnter({
        key: "Enter",
        shiftKey: false,
        nativeEvent: { isComposing: true },
      }),
    ).toBe(false);
    expect(
      shouldSendOnEnter({ key: "Enter", shiftKey: false, keyCode: 229 }),
    ).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/lib/composer-enter.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
export function shouldSendOnEnter(event: {
  key: string;
  shiftKey: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean };
}): boolean {
  if (event.key !== "Enter" || event.shiftKey) {
    return false;
  }
  if (event.nativeEvent?.isComposing || event.keyCode === 229) {
    return false;
  }
  return true;
}
```

Composer `onKeyDown` becomes:

```ts
function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (!shouldSendOnEnter(event)) {
    return;
  }
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/lib/composer-enter.test.ts src/components/chat/composer.test.ts`
Expected: PASS

---

### Task 2: 压缩入口始终可见

**Files:**
- Modify: `apps/desktop/src/lib/compact-context.ts`
- Modify: `apps/desktop/src/lib/compact-context.test.ts`
- Modify: `apps/desktop/src/components/chat/composer.tsx`
- Modify: `apps/desktop/src/components/chat/composer.test.ts`

**Interfaces:**
- Consumes: existing `countUserTurns`
- Produces:
  - `canShowCompact(...)` true when session selected, status !== `"running"`, not compacting
  - `canRunCompact(...)` true when `canShowCompact` and `userTurnCount > 4` and not `compactLocked`
  - `compactHint(...)` returns `null` when runnable, otherwise `再完成 N 轮对话后可压缩` or `请先再发一轮后再压缩`

- [ ] **Step 1: Write the failing test**

Update `compact-context.test.ts` so idle with 1 turn still shows compact, `canRunCompact` is false until 5 turns, locked compact shows the lock hint.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/lib/compact-context.test.ts`
Expected: FAIL on `canRunCompact` / new `canShowCompact` behavior.

- [ ] **Step 3: Write minimal implementation**

`canShowCompact` ignores turn count and lock. `canRunCompact` keeps the old eligibility rule. Composer disables the button when `!canRunCompact` and renders `[data-compact-hint]`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/lib/compact-context.test.ts src/components/chat/composer.test.ts`
Expected: PASS

---

### Task 3: 助手消息 Markdown 渲染

**Files:**
- Create: `apps/desktop/src/lib/assistant-markdown.ts`
- Create: `apps/desktop/src/lib/assistant-markdown.test.ts`
- Modify: `apps/desktop/src/components/chat/message-bubble.tsx`
- Modify: `apps/desktop/src/components/chat/message-bubble.test.ts`
- Modify: `apps/desktop/src/styles.css`

**Interfaces:**
- Produces: `renderAssistantMarkdown(content: string): string` wrapping `stripDiffReportFence` + `renderSafeMarkdown`, falling back to escaped plain text on throw.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { renderAssistantMarkdown } from "./assistant-markdown";

describe("renderAssistantMarkdown", () => {
  it("renders headings and keeps script tags escaped", () => {
    const html = renderAssistantMarkdown("# 标题\n\n<script>alert(1)</script>");
    expect(html).toContain("<h1>标题</h1>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });
});
```

Message bubble source test requires `renderAssistantMarkdown` and `data-message-markdown`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/lib/assistant-markdown.test.ts src/components/chat/message-bubble.test.ts`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

Assistant bubble renders markdown HTML in `.message-markdown[data-message-markdown]`. Empty streaming content still shows `…`. Add bubble markdown CSS for headings, lists, tables, pre/code.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/lib/assistant-markdown.test.ts src/components/chat/message-bubble.test.ts`
Expected: PASS

---

### Task 4: 运行中提示

**Files:**
- Create: `apps/desktop/src/lib/run-activity.ts`
- Create: `apps/desktop/src/lib/run-activity.test.ts`
- Create: `apps/desktop/src/components/chat/run-activity.tsx`
- Modify: `apps/desktop/src/components/chat/chat-pane.tsx`
- Modify: `apps/desktop/src/components/chat/session-list.tsx`
- Modify: `apps/desktop/src/components/chat/session-list.test.ts`
- Modify: `apps/desktop/src/styles.css`

**Interfaces:**
- Produces: `shouldShowRunActivity(status, items): boolean` true when `status === "running"` and no streaming assistant item has non-empty content.

- [ ] **Step 1: Write the failing test**

Cover idle false, running with empty items true, running with streaming content false.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/lib/run-activity.test.ts`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

ChatPane inserts `[data-run-activity]` with 「正在思考」. SessionList marks the running session with `[data-session-running]` and 「运行中」. CSS adds pulse; reduced motion disables it. Do not insert a new `span.font-mono` before the existing session header status span.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/lib/run-activity.test.ts src/components/chat/session-list.test.ts`
Expected: PASS

---

### Task 5: 可点击控件手型光标

**Files:**
- Modify: `apps/desktop/src/styles.css`
- Create: `apps/desktop/src/styles.cursor.test.ts`

- [ ] **Step 1: Write the failing test**

Read `styles.css` and assert it contains `button:not(:disabled)` plus `cursor: pointer`, and `button:disabled` plus `cursor: not-allowed`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/styles.cursor.test.ts`
Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

Add the global pointer rules from the spec.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/styles.cursor.test.ts`
Expected: PASS

---

### Task 6: 冒烟与回归

**Files:**
- Modify: `apps/desktop/e2e/helpers.ts`
- Modify: `apps/desktop/e2e/workbench.smoke.spec.ts`

- [ ] **Step 1: Add history helper and smoke**

Append an assistant message containing `# E2E_MD_TITLE` and `<script>alert(1)</script>`. After reselect, assert `[data-message-markdown] h1` has `E2E_MD_TITLE` and the chat list has no `script` element.

Also assert idle selected session shows `[data-compact-context]` even before five turns; existing five-turn compact test still expects the button visible.

- [ ] **Step 2: Run unit tests and smoke**

Run: `pnpm --filter @agent2026/desktop test`
Run: `pnpm test`
Run: `pnpm --filter @agent2026/desktop test:e2e`
Expected: all pass.

- [ ] **Step 3: Verify in the running desktop UI**

Confirm markdown, pointer cursor, Enter send, compact visibility, and running indicators on the Electron workbench.
