# Pi Agent Kernel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 agent2026 的对话内核换成 Pi（`pi-agent-core` + `pi-ai`），工作台 HTTP/WS 契约保持，会话改 JSONL，通用 MCP 改 Pi MCP，OpenViking 记忆仍走现有挂载。

**Architecture:** Server 装配 `Agent` + `createModels()`；会话由 `JsonlPiSessionStore` 读写 `~/.agent2026/pi-sessions/`；Pi 事件映射为现有 `RunEvent`；`beforeToolCall` 接 `PermissionBroker`；用户 MCP 走 `@earendil-works/pi-mcp`；OV 继续 `packages/mcp` supervisor。`Runner` / `packages/providers` 退出主路径。

**Tech Stack:** TypeScript, Vitest, Fastify, `@earendil-works/pi-agent-core@1.11.0`, `@earendil-works/pi-ai@1.11.0`, `@earendil-works/pi-mcp@1.11.0`, `@earendil-works/pi-schema@1.11.0`

## Global Constraints

- Node.js **>=22.19.0**（Pi packages `engines.node`）
- Pin Pi packages to **1.11.0**
- Do **not** depend on `pi-coding-agent` or experimental `pi-durable`
- `pi-agent-core@1.11.0` exports only `Agent`, loop, proxy, types — **no** `JsonlSessionRepo` / `AgentHarness`
- Desktop must not import Pi; Renderer talks HTTP/WS only
- Keep `RunEvent` union in `packages/shared/src/events.ts` unchanged
- Keep permission modes `default` | `ask_all` | `allowlist`
- Builtin tools remain only `read_file` and `http_fetch`; do **not** enable Pi `bash`/`edit`/`write`
- General MCP tool names stay `{server}__{tool}` (not Pi default `mcp__{server}__{tool}`)
- OpenViking stays on existing supervisor + `packages/mcp`; memory facades bypass PermissionBroker
- Session dir: `~/.agent2026/pi-sessions/`; Pi auth/models: `~/.agent2026/pi/auth.json` and `~/.agent2026/pi/models.json`
- Do **not** read/write CLI `~/.pi`
- Migration failure: session list/create return error; never serve mixed SQLite+JSONL
- CI: faux pi-ai provider, no real API key, no real OpenViking
- Frequent commits per task; do not push unless asked

## File map

| Path | Role |
|------|------|
| `packages/server/package.json` | Add Pi deps |
| `packages/server/src/pi/paths.ts` | Session/auth/models/migration marker paths |
| `packages/server/src/pi/jsonl-session-store.ts` | JSONL session CRUD + DTO projection |
| `packages/server/src/pi/jsonl-session-store.test.ts` | Session store tests |
| `packages/server/src/pi/migrate-sqlite-sessions.ts` | SQLite → JSONL |
| `packages/server/src/pi/migrate-sqlite-sessions.test.ts` | Migration tests |
| `packages/server/src/pi/file-credential-store.ts` | Pi `CredentialStore` on `auth.json` |
| `packages/server/src/pi/models-file.ts` | Custom provider catalog in `models.json` |
| `packages/server/src/pi/import-legacy-providers.ts` | Import old config/credentials |
| `packages/server/src/pi/create-models.ts` | `createModels` + openai/anthropic/custom |
| `packages/server/src/pi/complete-text.ts` | Distill helper via `models.completeSimple` |
| `packages/server/src/pi/builtin-tools.ts` | `read_file` / `http_fetch` as `AgentTool` |
| `packages/server/src/pi/mcp-tools.ts` | Pi MCP → `AgentTool` with `server__tool` names |
| `packages/server/src/pi/general-mcp-supervisor.ts` | User MCP lifecycle via pi-mcp |
| `packages/server/src/pi/map-agent-event.ts` | `AgentEvent` → `RunEvent` |
| `packages/server/src/pi/permission-hook.ts` | `beforeToolCall` → PermissionBroker |
| `packages/server/src/pi/run-session.ts` | One WS run on Pi Agent |
| `packages/server/src/assemble/runtime.ts` | Replace Runner assembly |
| `packages/server/src/routes/sessions.ts` | Use JSONL store |
| `packages/server/src/routes/runs.ts` | Call `runPiSession` |
| `packages/server/src/app.ts` | Wire store, migration, dual MCP |
| `packages/shared/src/config.ts` | Model id stays `provider/model`; providers optional after import |
| `apps/desktop/src/components/settings/settings-page.tsx` | Model/provider UI writes Pi-backed APIs |
| `README.md` | Node 22.19+ and package table |
| `docs/learning/P6-PI-KERNEL.md` | Call-chain notes |

---

### Task 1: Pin Pi deps and Node floor

**Files:**
- Modify: `packages/server/package.json`
- Modify: `README.md` (engines note only in this task; full rewrite in Task 12)
- Modify: `packages/server/src/index.ts`
- Test: `packages/server/src/pi/node-version.test.ts`

**Interfaces:**
- Produces: `assertNodeVersion(version = process.versions.node): void` in `packages/server/src/pi/node-version.ts`

- [ ] **Step 1: Write the failing test**

```ts
// packages/server/src/pi/node-version.test.ts
import { describe, expect, it } from "vitest";
import { assertNodeVersion } from "./node-version.js";

describe("assertNodeVersion", () => {
  it("accepts 22.19.0", () => {
    expect(() => assertNodeVersion("22.19.0")).not.toThrow();
  });
  it("rejects 22.18.0", () => {
    expect(() => assertNodeVersion("22.18.0")).toThrow(/22\.19/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/server exec vitest run src/pi/node-version.test.ts`
Expected: FAIL with cannot find module `./node-version.js`

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/server/src/pi/node-version.ts
function parse(version: string): [number, number, number] {
  const [maj, min, pat] = version.split(".").map((part) => Number(part));
  return [maj ?? 0, min ?? 0, pat ?? 0];
}

export function assertNodeVersion(version = process.versions.node): void {
  const [maj, min] = parse(version);
  if (maj > 22 || (maj === 22 && min >= 19)) return;
  throw new Error(
    `agent2026 requires Node.js >=22.19.0 (Pi). Current: ${version}`,
  );
}
```

```ts
// packages/server/src/index.ts — add at top after imports
import { assertNodeVersion } from "./pi/node-version.js";
assertNodeVersion();
```

Add to `packages/server/package.json` dependencies:

```json
"@earendil-works/pi-agent-core": "1.11.0",
"@earendil-works/pi-ai": "1.11.0",
"@earendil-works/pi-mcp": "1.11.0",
"@earendil-works/pi-schema": "1.11.0"
```

Run: `pnpm install`

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/server exec vitest run src/pi/node-version.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/server/package.json packages/server/src/index.ts packages/server/src/pi/node-version.ts packages/server/src/pi/node-version.test.ts pnpm-lock.yaml
git commit -m "chore(server): pin Pi 1.11.0 and require Node 22.19"
```

---

### Task 2: JSONL session store

**Files:**
- Create: `packages/server/src/pi/paths.ts`
- Create: `packages/server/src/pi/jsonl-session-store.ts`
- Test: `packages/server/src/pi/jsonl-session-store.test.ts`

**Interfaces:**
- Produces:

```ts
export type PiSessionRecord = {
  id: string;
  title?: string;
  createdAt: Date;
  updatedAt: Date;
};

export class JsonlPiSessionStore {
  constructor(rootDir: string);
  create(input?: { title?: string; id?: string }): Promise<{ id: string }>;
  list(): Promise<PiSessionRecord[]>;
  get(id: string): Promise<PiSessionRecord | undefined>;
  getMessages(id: string): Promise<import("@earendil-works/pi-agent-core").AgentMessage[]>;
  replaceMessages(id: string, messages: import("@earendil-works/pi-agent-core").AgentMessage[]): Promise<void>;
  appendMessages(id: string, messages: import("@earendil-works/pi-agent-core").AgentMessage[]): Promise<void>;
}
```

JSONL line 1: `{ "type":"session", "id", "title?", "createdAt", "updatedAt", "cwd" }`  
Later lines: `{ "type":"message", "id", "createdAt", "message": AgentMessage }`

- [ ] **Step 1: Write the failing test**

```ts
// packages/server/src/pi/jsonl-session-store.test.ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JsonlPiSessionStore } from "./jsonl-session-store.js";

describe("JsonlPiSessionStore", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("creates lists and round-trips messages", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "hello" });
    await store.appendMessages(id, [
      { role: "user", content: "hi", timestamp: Date.now() },
    ]);
    const listed = await store.list();
    expect(listed.map((s) => s.id)).toContain(id);
    const messages = await store.getMessages(id);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: "user", content: "hi" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/server exec vitest run src/pi/jsonl-session-store.test.ts`
Expected: FAIL module not found

- [ ] **Step 3: Write minimal implementation**

```ts
// packages/server/src/pi/paths.ts
import { homedir } from "node:os";
import { join } from "node:path";

export function agentHomeDir(): string {
  return join(homedir(), ".agent2026");
}
export function defaultPiSessionsDir(): string {
  return join(agentHomeDir(), "pi-sessions");
}
export function defaultPiAuthPath(): string {
  return join(agentHomeDir(), "pi", "auth.json");
}
export function defaultPiModelsPath(): string {
  return join(agentHomeDir(), "pi", "models.json");
}
export function defaultMigrationMarkerPath(): string {
  return join(agentHomeDir(), "pi-sessions", ".migrated-from-sqlite.json");
}
```

Implement `JsonlPiSessionStore` with `mkdirSync`, one file `{id}.jsonl` per session, rewrite `updatedAt` on append. `create` uses `crypto.randomUUID()` unless `id` given. Corrupt JSON throws; `get` of missing id returns `undefined`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @agent2026/server exec vitest run src/pi/jsonl-session-store.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/pi/paths.ts packages/server/src/pi/jsonl-session-store.ts packages/server/src/pi/jsonl-session-store.test.ts
git commit -m "feat(server): persist Pi sessions as JSONL"
```

---

### Task 3: SQLite session migration

**Files:**
- Create: `packages/server/src/pi/migrate-sqlite-sessions.ts`
- Test: `packages/server/src/pi/migrate-sqlite-sessions.test.ts`
- Modify: `packages/server/src/db/schema.ts` only if a migration table is needed — prefer marker file from Task 2

**Interfaces:**
- Consumes: `JsonlPiSessionStore`, `SqliteSessionStore`, `defaultMigrationMarkerPath`
- Produces:

```ts
export async function migrateSqliteSessions(input: {
  sqlite: import("../store/sqlite-session-store.js").SqliteSessionStore;
  jsonl: JsonlPiSessionStore;
  markerPath: string;
}): Promise<{ migrated: number; skipped: number }>;
```

Map old messages:
- `user` → `{ role:"user", content, timestamp }`
- `assistant` → `{ role:"assistant", content: text blocks + toolCall blocks, ... }`
- `tool` → `{ role:"toolResult", toolCallId, toolName: "unknown", content:[{type:"text", text}], isError:false, timestamp }`
- `system` skip (system is per-run, not stored)

Marker JSON: `{ "done": true, "sessionIds": string[] }`  
Re-entry: skip ids already in `sessionIds`. If throw mid-way, do **not** write `done:true`.

- [ ] **Step 1: Write the failing test**

```ts
// packages/server/src/pi/migrate-sqlite-sessions.test.ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqlite } from "../db/sqlite.js";
import { SqliteSessionStore } from "../store/sqlite-session-store.js";
import { JsonlPiSessionStore } from "./jsonl-session-store.js";
import { migrateSqliteSessions } from "./migrate-sqlite-sessions.js";

describe("migrateSqliteSessions", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("imports sqlite sessions once and is re-entrant", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-mig-"));
    const db = openSqlite(join(dir, "data.sqlite"));
    const sqlite = new SqliteSessionStore(db);
    const created = await sqlite.create({ title: "old" });
    await sqlite.appendMessage(created.id, { role: "user", content: "hi" });
    await sqlite.appendMessage(created.id, {
      role: "assistant",
      content: "hello",
    });
    const jsonl = new JsonlPiSessionStore(join(dir, "pi-sessions"));
    const markerPath = join(dir, "pi-sessions", ".migrated-from-sqlite.json");

    const first = await migrateSqliteSessions({ sqlite, jsonl, markerPath });
    expect(first.migrated).toBe(1);
    expect(await jsonl.getMessages(created.id)).toHaveLength(2);

    const second = await migrateSqliteSessions({ sqlite, jsonl, markerPath });
    expect(second.migrated).toBe(0);
    db.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @agent2026/server exec vitest run src/pi/migrate-sqlite-sessions.test.ts`
Expected: FAIL module not found

- [ ] **Step 3: Implement `migrateSqliteSessions` and `readMigrationState(markerPath)`**

If marker missing, treat as not done. On success write `{ done:true, sessionIds }`.

- [ ] **Step 4: Run test to verify it passes**

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/pi/migrate-sqlite-sessions.ts packages/server/src/pi/migrate-sqlite-sessions.test.ts
git commit -m "feat(server): migrate SQLite sessions into Pi JSONL"
```

---

### Task 4: Pi auth/models files and legacy import

**Files:**
- Create: `packages/server/src/pi/file-credential-store.ts`
- Create: `packages/server/src/pi/models-file.ts`
- Create: `packages/server/src/pi/import-legacy-providers.ts`
- Test: `packages/server/src/pi/import-legacy-providers.test.ts`

**Interfaces:**
- Produces: `createFileCredentialStore(authPath: string): CredentialStore`
- Produces: `readModelsFile` / `writeModelsFile` for `{ providers: Record<string, { type, baseUrl, models: string[] }> }`
- Produces: `importLegacyProviders({ config, credentials, authPath, modelsPath, markerPath }): Promise<void>`

`auth.json` shape: `{ [providerId]: { type:"api_key", key: string } }`  
Import mapping: old `openai` / `custom` → provider id `openai` if default OpenAI URL else keep entry key; `anthropic` → `anthropic`.  
Write `agents.default.model` unchanged if already `provider/model`.  
Marker: `~/.agent2026/pi/.imported-legacy.json`

- [ ] **Step 1: Write failing test** that writes a temp `credentials.yaml` + config with `OPENAI_API_KEY`, runs import, reads `auth.json` key, second run does not throw.

- [ ] **Step 2: Run test, expect FAIL**

- [ ] **Step 3: Implement file store `read/list/modify/delete` with serialized writes (`mode 0o600`). Implement import.**

- [ ] **Step 4: Run test, expect PASS**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat(server): store Pi credentials and import legacy providers"
```

---

### Task 5: createModels runtime and complete-text

**Files:**
- Create: `packages/server/src/pi/create-models.ts`
- Create: `packages/server/src/pi/complete-text.ts`
- Test: `packages/server/src/pi/create-models.test.ts`

**Interfaces:**
- Produces:

```ts
export function createAppModels(input: {
  credentials: CredentialStore;
  modelsFile: ModelsFile;
}): MutableModels;

export async function completeText(input: {
  models: Models;
  modelRef: string; // "openai/gpt-4.1"
  system: string;
  user: string;
  signal?: AbortSignal;
}): Promise<string>;
```

Register `openaiProvider()` and `anthropicProvider()`. For custom `baseUrl`, `createProvider` with `openai-completions` API from `@earendil-works/pi-ai/api/openai-completions` (read that module's exported stream helpers at implement time; do not invent names).  
`parseModelRef("openai/gpt-4.1")` → `{ provider:"openai", id:"gpt-4.1" }`.

- [ ] **Step 1: Failing test using `fauxProvider` from `@earendil-works/pi-ai`:** register faux, `completeText` returns scripted `"distilled"`.

```ts
import { createModels, fauxProvider, fauxAssistantMessage } from "@earendil-works/pi-ai";
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement create-models + complete-text** (`models.completeSimple`)

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit** `feat(server): assemble pi-ai Models runtime`

---

### Task 6: Builtin AgentTools

**Files:**
- Create: `packages/server/src/pi/builtin-tools.ts`
- Test: `packages/server/src/pi/builtin-tools.test.ts`
- Reuse path logic from `packages/core/src/tools/builtin/read-file.ts` and fetch limits from `http-fetch.ts` by copying the functions into `builtin-tools.ts` (core will leave the main path).

**Interfaces:**
- Produces: `createBuiltinAgentTools(workspaceRoot: string, enabled: Array<"read_file"|"http_fetch">): AgentTool[]`

`execute` returns `{ content:[{ type:"text", text }], details: undefined }`. Traversal throws or `isError:true`.

- [ ] **Step 1: Test `read_file` reads a temp file; `../` rejects**

- [ ] **Step 2: FAIL**

- [ ] **Step 3: Implement tools with parameters `{ type:"object", properties:{...}, required:[...] }`**

- [ ] **Step 4: PASS**

- [ ] **Step 5: Commit** `feat(server): expose builtin tools as Pi AgentTools`

---

### Task 7: General MCP via pi-mcp

**Files:**
- Create: `packages/server/src/pi/mcp-tools.ts`
- Create: `packages/server/src/pi/general-mcp-supervisor.ts`
- Test: `packages/server/src/pi/mcp-tools.test.ts`
- Keep: `packages/server/src/mcp/supervisor.ts` for OpenViking only

**Interfaces:**
- Produces: `namespacedToolName(server: string, tool: string): string` → `` `${server}__${tool}` ``
- Produces: `mcpToolsToAgentTools(server, client): AgentTool[]` using `toLlmContent` from `@earendil-works/pi-mcp`
- Produces: `GeneralMcpSupervisor` with same `reconcile/getStatus/refreshTools/shutdown` as today, plus `listAgentTools(mounted: string[]): AgentTool[]`
- OpenViking server name `openviking` is **skipped** by general supervisor

HTTP: `StreamableHttpTransport`; stdio: `StdioTransport`.

- [ ] **Step 1: Test name mapping `filesystem` + `read_file` → `filesystem__read_file`**

- [ ] **Step 2: FAIL**

- [ ] **Step 3: Implement mapper + supervisor. Inject `McpClient` factory in tests.**

- [ ] **Step 4: PASS**

- [ ] **Step 5: Commit** `feat(server): run user MCP servers through pi-mcp`

---

### Task 8: Event map, permission hook, runPiSession

**Files:**
- Create: `packages/server/src/pi/map-agent-event.ts`
- Create: `packages/server/src/pi/permission-hook.ts`
- Create: `packages/server/src/pi/run-session.ts`
- Test: `packages/server/src/pi/map-agent-event.test.ts`
- Test: `packages/server/src/pi/run-session.test.ts`
- Modify: `packages/server/src/trace/run-trace-recorder.ts` to accept `RunEvent` instead of `RunnerEvent` (same field names)

**Interfaces:**
- `mapAgentEvent(event: AgentEvent, ids: { runId }): RunEvent | RunEvent[] | undefined`
  - `message_update` + `assistantMessageEvent.type==="text_delta"` → `message_delta`
  - `tool_execution_start` → `tool_start`
  - `tool_execution_end` → `tool_end` (`result` = text from content)
  - `agent_end` does **not** emit `run_end` (run-session does)
- `createBeforeToolCall(opts)` returns Pi `beforeToolCall`; deny → `{ block:true, reason }`
- `runPiSession(...)` returns `{ reason, messages }`

`maxTurns`: count `turn_end`; `finishTurn` returns `{ action:"end" }` when turns >= maxTurns.  
`maxToolCalls`: count tool executions; further `beforeToolCall` blocks with `Tool call limit exceeded`.

Abort: `agent.abort()` when `signal` aborts.

- [ ] **Step 1: Unit-test mapper for text_delta and tool_execution_end**

- [ ] **Step 2: FAIL**

- [ ] **Step 3: Implement mapper, hook, runPiSession using faux provider**

run-session test: prompt `"hi"`, faux replies `"ok"`, collected events include `message_delta` and final reason `completed`. Second test: aborting signal yields `stopped`.

- [ ] **Step 4: PASS both tests**

- [ ] **Step 5: Commit** `feat(server): run Pi Agent and map events to RunEvent`

---

### Task 9: Wire sessions, runs, app, consolidator

**Files:**
- Modify: `packages/server/src/app.ts`
- Modify: `packages/server/src/routes/sessions.ts`
- Modify: `packages/server/src/routes/runs.ts`
- Modify: `packages/server/src/routes/traces.ts` (session existence via JSONL store)
- Modify: `packages/server/src/routes/memory.ts` (`sessionStore` type)
- Modify: `packages/server/src/memory/consolidator.ts` (`getModel` → `completeText`)
- Modify: `packages/server/src/assemble/runtime.ts` (Pi assembly)
- Modify: `packages/server/src/routes/runs.test.ts` and other tests that inject `ModelPort`
- Create: `packages/server/src/pi/test-runtime.ts` helper that builds faux models for `createApp`

**Interfaces:**
- `CreateAppOptions` replace `model?: ModelPort` with `piModels?: MutableModels` and optional path overrides: `piSessionsDir`, `piAuthPath`, `piModelsPath`
- Session routes project Pi messages to `MessageDto`: user/assistant text; assistant tool-only → `JSON.stringify(toolCalls)`; toolResult → text
- Startup order: open sqlite (traces + migration source) → jsonl store → migrate if marker not done → import legacy providers → createModels → listen
- If migration throws, `registerSessionsRoutes` returns 503 `{ error:"session_migration_failed" }`

- [ ] **Step 1: Change `runs.test.ts` helper to inject faux models; first test expects streamed hello. Run, expect FAIL**

- [ ] **Step 2: Wire app/routes/run-session until `runs.test.ts` passes**

Keep permission and stop tests green. Distill tests: consolidator uses `completeText`.

- [ ] **Step 3: `pnpm --filter @agent2026/server test` all pass**

- [ ] **Step 4: Commit** `feat(server): switch HTTP/WS runtime to Pi`

---

### Task 10: Desktop settings and credentials

**Files:**
- Modify: `packages/server/src/routes/credentials.ts` — `PUT /credentials/:providerId` writes Pi auth (`openai` / `anthropic` / custom id); GET lists providers with `{ ref: providerId, set: boolean }` **without** returning secrets
- Modify: `packages/shared/src/credentials.ts` only if DTO needs `providerId`; prefer keep `ref` = provider id
- Modify: `apps/desktop/src/stores/settings-store.ts` `ProviderSaveInput` still has format/baseUrl/model; save writes config model id `provider/model` and credential by provider id
- Modify: `apps/desktop/src/components/settings/settings-page.tsx` copy: storage path `~/.agent2026/pi/auth.json`
- Test: `packages/server/src/routes/credentials` via existing app tests or new `credentials-pi.test.ts`

Custom OpenAI-compatible baseUrl persisted in `models.json` and `config.yaml` `providers.entries` may remain as UI cache, but runtime reads Pi files after import.

- [ ] **Step 1: Failing test PUT credential then GET shows set:true, body has no raw key**

- [ ] **Step 2–4: Implement and pass**

- [ ] **Step 5: Commit** `feat: persist model API keys in Pi auth.json`

---

### Task 11: Dual MCP wiring and OV isolation

**Files:**
- Modify: `packages/server/src/app.ts` `reconcileAll`: `generalMcp.reconcile` for non-OV servers; existing `mcp.reconcile` only needs OV
- Modify: `packages/server/src/routes/mcp.ts` to read general supervisor status, merging OV status from existing supervisor so settings still lists OpenViking if present
- Modify: `packages/server/src/assemble/runtime.ts` tools = builtin + general MCP tools; do **not** mount user MCP through old ToolPort
- Test: `packages/server/src/routes/mcp.test.ts` still passes; add test that OV port is still `mcp.getPort("openviking")`

- [ ] **Step 1: Adjust mcp tests if supervisor injection point changed; run FAIL if routes still point at old-only supervisor**

- [ ] **Step 2: Implement dual wiring**

- [ ] **Step 3: server tests PASS**

- [ ] **Step 4: Commit** `feat(server): split user MCP (pi-mcp) from OpenViking MCP`

---

### Task 12: Docs, leftover cleanup, full test

**Files:**
- Modify: `README.md` Node 22.19+, package table (`core`/`providers` no longer main path)
- Create: `docs/learning/P6-PI-KERNEL.md`
- Modify: `docs/superpowers/specs/2026-09-05-agent-runtime-design.md` status line: kernel path superseded by `2026-12-25-pi-agent-kernel-design.md`
- Modify: `docs/superpowers/specs/2026-12-25-pi-agent-kernel-design.md` status `已实现` only after tests pass
- Grep `@agent2026/providers` and `new Runner` — main path must be gone; leftover packages may remain unused until a follow-up delete
- Modify: `apps/desktop` electron main if it checks Node — optional; Server already asserts

- [ ] **Step 1: Write P6 note with call chain** WS run → `runPiSession` → `Agent.prompt` → `mapAgentEvent` → Desktop

- [ ] **Step 2: Run `pnpm test` Expected: all packages PASS**

- [ ] **Step 3: Commit** `docs: record Pi kernel cutover`

---

## Spec coverage

| Spec section | Task |
|--------------|------|
| Pi Agent loop | 8, 9 |
| pi-ai + native auth/models | 4, 5, 10 |
| JSONL sessions | 2, 9 |
| SQLite migration | 3, 9 |
| Trace SQLite | 8, 9 |
| HTTP/WS RunEvent | 8, 9 |
| Builtin tools | 6 |
| Pi MCP + name `server__tool` | 7, 11 |
| OV unchanged mount | 11 |
| Permissions / stop | 8, 9 |
| Distill uses pi-ai | 5, 9 |
| Node 22.19 | 1, 12 |
| Docs | 12 |
| Non-goals bash/TUI/durable | Global Constraints |
