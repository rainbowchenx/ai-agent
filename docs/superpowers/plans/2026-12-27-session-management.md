# Session Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有桌面工作台会话列表中支持重命名和删除，删除时同步去掉 JSONL 与该会话 Trace。

**Architecture:** 桌面继续只走 HTTP。Server 新增 `PATCH /sessions/:id` 与 `DELETE /sessions/:id`。JSONL 头保存标题；删除前用 `RunHub.findLiveRunBySession` 拒绝忙碌会话。删除成功后清掉该会话 Trace/spans 和召回缓存。

**Tech Stack:** TypeScript、Vitest、Fastify、better-sqlite3、React 19、Playwright Electron。

## Global Constraints

- 桌面 Renderer 不得 import Pi；只走现有 HTTP/WS。
- 本轮只做会话重命名和删除；不做分支、运行反馈、上下文压缩、`bash` / `edit` / `write`。
- 运行中可以重命名；运行中删除返回 409 `{ "error": "session_busy" }`，不自动 abort。
- 标题去掉首尾空格；空标题合法，响应省略 `title`，列表显示「未命名会话」。
- 重命名 body 必须包含字符串字段 `title`；否则 400 `{ "error": "invalid_title" }`。
- 非法 session id 返回 400 `{ "error": "invalid_session_id" }`；不存在返回 404 `{ "error": "not_found" }`。
- 删除顺序：校验 → 忙碌则 409 → 删 JSONL → 删 spans 再删 traces → `clearSession`。
- 现有 `data-session-list`、`data-session-create`、`data-session-title-input`、`data-session-item`、`data-session-id` 不得改名或删除。
- 新增选择器固定为 `data-session-rename`、`data-session-delete`、`data-session-rename-input`、`data-session-delete-confirm`。
- 不改布局、系统标题栏、玻璃视觉、权限 `tool_start` 时机、MCP 工具命名、记忆写入白名单。
- 测试使用 faux / 临时目录，不打真实网，不依赖真实 API Key。
- 用户未要求时不要 `git commit`。

---

## File Structure

| 文件 | 职责 |
|------|------|
| `packages/shared/src/api.ts` | `PatchSessionRequest`、`PatchSessionResponse`、`DeleteSessionResponse` |
| `packages/shared/src/index.ts` | 导出新类型 |
| `packages/server/src/pi/jsonl-session-store.ts` | `updateTitle`、`delete` |
| `packages/server/src/pi/jsonl-session-store.test.ts` | Store 重命名与删除 |
| `packages/server/src/store/sqlite-trace-port.ts` | `deleteBySessionId` |
| `packages/server/src/store/sqlite-trace-port.test.ts` | Trace 按会话删除 |
| `packages/server/src/routes/sessions.ts` | `PATCH` / `DELETE` |
| `packages/server/src/routes/sessions.test.ts` | 路由成功、400、404、409、Trace 清理 |
| `packages/server/src/app.ts` | 把 `hub`、`tracePort`、`memoryRecaller` 传给 sessions 路由 |
| `apps/desktop/src/lib/api.ts` | `patchSession`、`deleteSession` |
| `apps/desktop/src/stores/session-store.ts` | `renameSession`、`deleteSession` |
| `apps/desktop/src/stores/session-store.test.ts` | 重命名刷新、删当前会话后选下一条、409 |
| `apps/desktop/src/components/chat/session-list.tsx` | 行内重命名/删除与确认框 |
| `apps/desktop/src/components/chat/session-list.test.ts` | 断言新增选择器 markup |
| `apps/desktop/src/styles.css` | 行操作按钮显隐，沿用现有 token |
| `apps/desktop/e2e/workbench.smoke.spec.ts` | 重命名与删除冒烟 |
| `apps/desktop/e2e/helpers.ts` | 如需，复用现有 `createSession` |

---

### Task 1: Shared session mutation DTOs

**Files:**
- Modify: `packages/shared/src/api.ts`
- Modify: `packages/shared/src/index.ts`

**Interfaces:**
- Consumes: existing `SessionSummary`
- Produces:
  - `PatchSessionRequest = { title: string }`
  - `PatchSessionResponse = SessionSummary`
  - `DeleteSessionResponse = { ok: true }`

- [ ] **Step 1: Add the types next to existing session DTOs**

In `packages/shared/src/api.ts`, after `GetSessionResponse`, add:

```ts
export type PatchSessionRequest = {
  title: string;
};

export type PatchSessionResponse = SessionSummary;

export type DeleteSessionResponse = {
  ok: true;
};
```

- [ ] **Step 2: Export the types from `packages/shared/src/index.ts`**

Add `PatchSessionRequest`, `PatchSessionResponse`, and `DeleteSessionResponse` to the existing `export type { ... } from "./api.js"` block.

- [ ] **Step 3: Typecheck shared**

Run: `pnpm --filter @agent2026/shared exec tsc --noEmit`
Expected: PASS

---

### Task 2: JSONL store rename and delete

**Files:**
- Modify: `packages/server/src/pi/jsonl-session-store.ts`
- Test: `packages/server/src/pi/jsonl-session-store.test.ts`

**Interfaces:**
- Consumes: existing `JsonlPiSessionStore`, `PiSessionRecord`, `assertSafeSessionId`
- Produces:
  - `updateTitle(id: string, title: string | undefined): Promise<PiSessionRecord>`
  - `delete(id: string): Promise<boolean>` — `false` when the file is missing

- [ ] **Step 1: Write the failing store tests**

Append to `packages/server/src/pi/jsonl-session-store.test.ts`:

```ts
  it("updateTitle writes the new title and refreshes updatedAt", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-rename-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "old" });
    const before = await store.get(id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const updated = await store.updateTitle(id, "new");
    expect(updated.title).toBe("new");
    expect(updated.updatedAt.getTime()).toBeGreaterThan(before!.updatedAt.getTime());
    const listed = await store.list();
    expect(listed[0]?.title).toBe("new");
    const messages = await store.getMessages(id);
    expect(messages).toEqual([]);
  });

  it("updateTitle drops an empty title", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-rename-empty-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "named" });
    const updated = await store.updateTitle(id, undefined);
    expect(updated.title).toBeUndefined();
    expect((await store.get(id))?.title).toBeUndefined();
  });

  it("delete removes the JSONL file so get and list miss it", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-delete-"));
    const store = new JsonlPiSessionStore(dir);
    const keep = await store.create({ title: "keep" });
    const drop = await store.create({ title: "drop" });
    expect(await store.delete(drop.id)).toBe(true);
    expect(await store.get(drop.id)).toBeUndefined();
    expect((await store.list()).map((session) => session.id)).toEqual([keep.id]);
    expect(await store.delete(drop.id)).toBe(false);
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @agent2026/server exec vitest run src/pi/jsonl-session-store.test.ts`
Expected: FAIL with `store.updateTitle is not a function` / `store.delete is not a function`

- [ ] **Step 3: Implement `updateTitle` and `delete`**

In `jsonl-session-store.ts`, import `unlink` is already present. Add methods on `JsonlPiSessionStore`:

```ts
  async updateTitle(
    id: string,
    title: string | undefined,
  ): Promise<PiSessionRecord> {
    assertSafeSessionId(id);
    return this.withLock(id, async () => {
      const path = sessionFilePath(this.rootDir, id);
      const { header, messages } = await readSessionFile(path);
      header.updatedAt = new Date().toISOString();
      if (title === undefined || title === "") {
        delete header.title;
      } else {
        header.title = title;
      }
      await atomicWriteFile(path, serializeSessionFile(header, messages));
      return toSessionRecord(header);
    });
  }

  async delete(id: string): Promise<boolean> {
    assertSafeSessionId(id);
    return this.withLock(id, async () => {
      const path = sessionFilePath(this.rootDir, id);
      try {
        await unlink(path);
        return true;
      } catch (error) {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          return false;
        }
        throw error;
      }
    });
  }
```

`updateTitle` on a missing file should throw the same read error as `getMessageRows`. The route maps missing sessions with `get` first.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @agent2026/server exec vitest run src/pi/jsonl-session-store.test.ts`
Expected: PASS

---

### Task 3: Delete traces by session

**Files:**
- Modify: `packages/server/src/store/sqlite-trace-port.ts`
- Create: `packages/server/src/store/sqlite-trace-port.test.ts`

**Interfaces:**
- Consumes: `openSqlite`, `SqliteTracePort.startTrace`, `startSpan`
- Produces: `deleteBySessionId(sessionId: string): Promise<void>`

- [ ] **Step 1: Write the failing trace-port test**

Create `packages/server/src/store/sqlite-trace-port.test.ts`:

```ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqlite } from "../db/sqlite.js";
import { SqliteTracePort } from "./sqlite-trace-port.js";

describe("SqliteTracePort.deleteBySessionId", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("removes traces and spans for one session and leaves others", async () => {
    dir = await mkdtemp(join(tmpdir(), "trace-del-"));
    const db = openSqlite(join(dir, "data.sqlite"));
    const port = new SqliteTracePort(db);
    const keep = await port.startTrace({ runId: "run-keep", sessionId: "sess-keep" });
    const drop = await port.startTrace({ runId: "run-drop", sessionId: "sess-drop" });
    await port.startSpan({
      traceId: drop.traceId,
      name: "generation",
      kind: "generation",
    });

    await port.deleteBySessionId("sess-drop");

    expect(await port.listRunsBySession("sess-drop", 20)).toEqual([]);
    expect(await port.getByRunId("run-drop")).toBeNull();
    expect((await port.listRunsBySession("sess-keep", 20)).map((run) => run.runId)).toEqual([
      "run-keep",
    ]);
    expect(keep.traceId).toEqual(expect.any(String));
    db.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/server exec vitest run src/store/sqlite-trace-port.test.ts`
Expected: FAIL with `port.deleteBySessionId is not a function`

- [ ] **Step 3: Implement `deleteBySessionId`**

Add to `SqliteTracePort`:

```ts
  async deleteBySessionId(sessionId: string): Promise<void> {
    const traces = this.db
      .prepare(`SELECT id FROM traces WHERE session_id = ?`)
      .all(sessionId) as Array<{ id: string }>;
    const deleteSpans = this.db.prepare(`DELETE FROM spans WHERE trace_id = ?`);
    const deleteTraces = this.db.prepare(`DELETE FROM traces WHERE session_id = ?`);
    const run = this.db.transaction(() => {
      for (const trace of traces) {
        deleteSpans.run(trace.id);
      }
      deleteTraces.run(sessionId);
    });
    run();
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/server exec vitest run src/store/sqlite-trace-port.test.ts`
Expected: PASS

---

### Task 4: PATCH and DELETE session routes

**Files:**
- Modify: `packages/server/src/routes/sessions.ts`
- Create: `packages/server/src/routes/sessions.test.ts`
- Modify: `packages/server/src/app.ts`

**Interfaces:**
- Consumes: `updateTitle`, `delete`, `deleteBySessionId`, `RunHub.findLiveRunBySession`, optional `MemoryRecaller.clearSession`
- Produces: `PATCH /sessions/:id`, `DELETE /sessions/:id`

- [ ] **Step 1: Write the failing route tests**

Create `packages/server/src/routes/sessions.test.ts` that builds a Fastify app with a temp JSONL store, sqlite traces, and `RunHub`. Cover:

```ts
it("PATCH /sessions/:id updates the title")
it("PATCH /sessions/:id stores a blank title as untitled")
it("PATCH /sessions/:id rejects a missing title field")
it("PATCH /sessions/:id returns 404 for a missing session")
it("PATCH /sessions/:id succeeds while the session has a live run")
it("DELETE /sessions/:id removes JSONL and traces")
it("DELETE /sessions/:id returns 409 while a live run exists")
it("DELETE /sessions/:id returns 404 for a missing session")
it("DELETE /sessions/:id rejects an unsafe id")
```

Use `app.inject`. For the live-run case, `hub.reserve("run-busy", id)`. After successful delete, assert `GET /sessions/:id` is 404 and `tracePort.listRunsBySession(id, 20)` is `[]`. Also spy `memoryRecaller.clearSession`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @agent2026/server exec vitest run src/routes/sessions.test.ts`
Expected: FAIL because PATCH/DELETE are not registered

- [ ] **Step 3: Implement the routes and wire `app.ts`**

Extend `SessionsRouteDeps`:

```ts
export type SessionsRouteDeps = {
  sessionStore: JsonlPiSessionStore;
  hub: RunHub;
  tracePort: SqliteTracePort;
  memoryRecaller?: MemoryRecaller;
  migrationFailed?: boolean;
};
```

PATCH handler:
1. migration guard
2. unsafe id → 400 `invalid_session_id`
3. body is not object or `title` is not string → 400 `invalid_title`
4. `get` missing → 404
5. `trimmed = title.trim()`; `updateTitle(id, trimmed === "" ? undefined : trimmed)`
6. return summary; omit `title` when undefined

DELETE handler:
1. migration guard
2. unsafe id → 400
3. `get` missing → 404
4. `hub.findLiveRunBySession(id)` → 409 `{ error: "session_busy" }`
5. `store.delete(id)`; if false → 404
6. `tracePort.deleteBySessionId(id)`
7. `memoryRecaller?.clearSession(id)`
8. return `{ ok: true }`
9. JSONL or Trace throw → 500

In `app.ts`:

```ts
  registerSessionsRoutes(app, {
    sessionStore,
    hub,
    tracePort,
    memoryRecaller,
    migrationFailed: sessionMigrationFailed,
  });
```

Keep `registerSessionsRoutes` after `hub` / `tracePort` / `memoryRecaller` exist. Current call site is already after those are created.

- [ ] **Step 4: Run route tests and existing session app tests**

Run: `pnpm --filter @agent2026/server exec vitest run src/routes/sessions.test.ts src/app.test.ts`
Expected: PASS

---

### Task 5: Desktop API and session store

**Files:**
- Modify: `apps/desktop/src/lib/api.ts`
- Modify: `apps/desktop/src/stores/session-store.ts`
- Modify: `apps/desktop/src/stores/session-store.test.ts`

**Interfaces:**
- Consumes: `PatchSessionResponse`, `DeleteSessionResponse`
- Produces:
  - `patchSession(baseUrl, id, title): Promise<PatchSessionResponse>`
  - `deleteSession(baseUrl, id): Promise<DeleteSessionResponse>`
  - `renameSession(id, title): Promise<boolean>`
  - `deleteSession(id): Promise<boolean>` on the store

- [ ] **Step 1: Write failing store tests**

In `session-store.test.ts`, mock `patchSession` and `deleteSession`. Add tests:

- `renameSession` trims, calls PATCH, refreshes list, returns true
- `renameSession` failure keeps `error` and returns false
- `deleteSession` of a non-selected session only refreshes the list
- `deleteSession` of the selected session selects `sessions[0]` after refresh
- `deleteSession` of the last remaining selected session clears selection, messages, and trace state
- `deleteSession` 409 sets error `请先停止当前运行` and returns false

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/stores/session-store.test.ts`
Expected: FAIL because `renameSession` / store `deleteSession` are missing

- [ ] **Step 3: Implement API helpers and store methods**

`patchSession` sends `PATCH` with `{ title }`. Non-OK throws `patch session ${status}`.
`deleteSession` sends `DELETE`. Status 409 throws `请先停止当前运行`. Other non-OK throws `delete session ${status}`.

Store `renameSession(id, title)`:
- trim is done by caller or store; store sends the raw input and lets server trim, but UI should trim before save
- on success `refreshSessions` and clear error
- on failure set error

Store `deleteSession(id)`:
- call API
- `refreshSessions`
- if deleted id was not selected, return true
- if remaining sessions exist, `selectSession(sessions[0].id)`
- else clear `selectedSessionId`, `run`, trace fields
- 409 / other errors set `error`

Do not call `stopRun` from delete.

- [ ] **Step 4: Run store tests**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/stores/session-store.test.ts`
Expected: PASS

---

### Task 6: Session list rename and delete UI

**Files:**
- Modify: `apps/desktop/src/components/chat/session-list.tsx`
- Create: `apps/desktop/src/components/chat/session-list.test.ts`
- Modify: `apps/desktop/src/styles.css`

**Interfaces:**
- Consumes: store `renameSession`, `deleteSession`
- Produces: row actions and confirm dialog with the required `data-*` selectors

- [ ] **Step 1: Write the failing markup test**

Create `session-list.test.ts` that reads the source and asserts it contains `data-session-rename`, `data-session-delete`, `data-session-rename-input`, `data-session-delete-confirm`, and still contains the original session selectors.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/components/chat/session-list.test.ts`
Expected: FAIL because the new selectors are absent

- [ ] **Step 3: Implement the list UI**

Replace the current session `<button>` with a row container that still exposes `data-session-item` and `data-session-id` on the selectable control. Structure:

- Row: hover/selected shows actions
- Main button selects the session
- Rename button `data-session-rename` stops propagation and enters edit mode
- Delete button `data-session-delete` stops propagation and opens confirm dialog
- Edit mode: input `data-session-rename-input`; Enter/blur saves trimmed title; Esc cancels
- Confirm dialog text includes `session.title || "未命名会话"`; confirm button `data-session-delete-confirm`

Keep create-session dialog unchanged. Use existing `Dialog`, `Button`, `Input`. Add CSS so `.session-row-actions` is hidden until `.session-row:hover` or `.session-row.active`.

Clicks on rename/delete must not select the session.

- [ ] **Step 4: Run markup test**

Run: `pnpm --filter @agent2026/desktop exec vitest run src/components/chat/session-list.test.ts`
Expected: PASS

---

### Task 7: Smoke coverage and full verification

**Files:**
- Modify: `apps/desktop/e2e/workbench.smoke.spec.ts`

**Interfaces:**
- Consumes: existing `createSession`, `openWorkbench`
- Produces: two smoke assertions for rename and delete

- [ ] **Step 1: Add smoke tests**

Append:

```ts
test("renames a session from the session list", async () => {
  const original = `e2e-rename-${Date.now()}`;
  const sessionId = await createSession(window, original);
  const renamed = `${original}-done`;
  const row = window.locator(`[data-session-item][data-session-id="${sessionId}"]`);
  await row.hover();
  await window.locator(`[data-session-id="${sessionId}"]`).locator("xpath=ancestor::*[contains(@class,'session-row')]").locator("[data-session-rename]").click();
  await window.locator("[data-session-rename-input]").fill(renamed);
  await window.locator("[data-session-rename-input]").press("Enter");
  await expect(window.locator("[data-session-list]")).toContainText(renamed);
});

test("deletes a session after confirm", async () => {
  const title = `e2e-delete-${Date.now()}`;
  const sessionId = await createSession(window, title);
  const row = window.locator(`[data-session-id="${sessionId}"]`);
  await row.hover();
  await window.locator(`[data-session-rename]`).first(); // do not use; click the matching row delete
  ...
});
```

Use stable locators: put `data-session-id` on the row wrapper as well, or click `[data-session-item][data-session-id=...]` then the sibling `[data-session-delete]`. Prefer putting both `data-session-item` and `data-session-id` on the row wrapper so existing helpers keep working:

`createSession` currently does:

```ts
const created = window.locator("[data-session-item]").filter({ hasText: title });
const sessionId = await created.getAttribute("data-session-id");
```

Keep `data-session-item` and `data-session-id` on the same element the helper already queries. If the selectable control remains that element, put the action buttons next to it inside a `.session-row` that also carries `data-session-id`.

Delete smoke:
1. create session
2. hover the row
3. click that row's `[data-session-delete]`
4. click `[data-session-delete-confirm]`
5. expect the session id locator to have count 0

- [ ] **Step 2: Run unit tests**

Run:
- `pnpm --filter @agent2026/shared test`
- `pnpm --filter @agent2026/server test`
- `pnpm --filter @agent2026/desktop test`

Expected: PASS

- [ ] **Step 3: Run Electron smoke**

Run: `pnpm test:e2e`
Expected: PASS, including the two new session tests

- [ ] **Step 4: Manual checks if e2e cannot cover them**

- Rename persists after reload
- Running session can be renamed
- Running session delete shows 请先停止当前运行

---
