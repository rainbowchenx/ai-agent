# Memory Browser (Phase A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sidebar「记忆系统」整页：左树 + 右详情/搜索结果；Server REST 白名单调 OV MCP 完成 list/read/find/forget。

**Architecture:** `packages/shared` 视图类型 → `memory/browse-openviking.ts`（门控 + 白名单 MCP + 解析）→ 扩展 `routes/memory.ts` → Desktop `AppView="memory"` + `MemoryBrowserPage`。不抽 MemoryPort；不改 Runner / recall 注入。

**Tech Stack:** TypeScript, Zod（仅既有模式）、Vitest、Fastify、React + Zustand（仅 ui-store view）、既有 `styles.css`

## Global Constraints

- No `MemoryPort` / no `packages/core` OV dependency
- Gate: `mcpServers.openviking.enabled` + OV status `ready` only（**not** autoDistill/autoRecall）
- Browser MCP whitelist may include `list`/`ls`/`read`/`find`/`search`/`forget` only — **never** `write`/`remember`
- Bypass PermissionBroker（same pattern as consolidator/recaller）
- Default tree root: `viking://~/memories/`
- URI must start with `viking://`; reject segments equal to `..`
- CI: mock ToolPort only
- After forget: do **not** clear MemoryRecaller session cache（explicit non-goal）

## File map

| Path | Role |
|------|------|
| `packages/shared/src/memory-browser.ts` | View types + re-export via index/api |
| `packages/server/src/memory/constants.ts` | Browse timeouts / limits |
| `packages/server/src/memory/browse-openviking.ts` | MCP facade |
| `packages/server/src/memory/browse-openviking.test.ts` | Unit tests |
| `packages/server/src/routes/memory.ts` | REST endpoints |
| `packages/server/src/routes/memory.test.ts` | Route tests |
| `packages/server/src/app.ts` | Inject browse deps |
| `apps/desktop/src/stores/ui-store.ts` | `AppView` + `"memory"` |
| `apps/desktop/src/components/layout/app-shell.tsx` | Nav enable |
| `apps/desktop/src/App.tsx` | Render page |
| `apps/desktop/src/components/memory/memory-browser-page.tsx` | UI |
| `apps/desktop/src/lib/api.ts` | Client helpers |
| `apps/desktop/src/styles.css` | Split-pane styles |
| `docs/learning/P5-MEMORY-BROWSER.md` | Smoke notes |
| Spec status update | `docs/superpowers/specs/2026-09-27-memory-browser-design.md` |

---

### Task 1: shared browser view types

**Files:**
- Create: `packages/shared/src/memory-browser.ts`
- Modify: `packages/shared/src/api.ts`（re-export types）
- Modify: `packages/shared/src/index.ts`（export types）

**Interfaces:**
- Produces: `MemoryTreeNode`, `MemoryTreeView`, `MemoryItemView`, `MemorySearchHit`, `MemorySearchView`, `MemoryDeleteResult`, `MemoryErrorBody`

- [ ] **Step 1: Add types file**

```ts
// packages/shared/src/memory-browser.ts
export type MemoryTreeNodeKind = "dir" | "file" | "unknown";

export type MemoryTreeNode = {
  uri: string;
  name: string;
  kind: MemoryTreeNodeKind;
  preview?: string;
};

export type MemoryTreeView = {
  uri: string;
  nodes: MemoryTreeNode[];
};

export type MemoryItemView = {
  uri: string;
  content: string;
  contentType?: "text" | "markdown";
};

export type MemorySearchHit = {
  uri?: string;
  title: string;
  snippet: string;
  score?: number;
};

export type MemorySearchView = {
  query: string;
  hits: MemorySearchHit[];
  source: "find" | "search" | "empty" | "error";
};

export type MemoryDeleteResult = {
  ok: true;
  uri: string;
};

export type MemoryErrorBody = {
  ok: false;
  reason: string;
};
```

- [ ] **Step 2: Export from `api.ts` and `index.ts`**

In `api.ts` add:
```ts
export type {
  MemoryDeleteResult,
  MemoryErrorBody,
  MemoryItemView,
  MemorySearchHit,
  MemorySearchView,
  MemoryTreeNode,
  MemoryTreeNodeKind,
  MemoryTreeView,
} from "./memory-browser.js";
```

In `index.ts` add matching named exports from `./memory-browser.js`.

- [ ] **Step 3: Typecheck shared**

Run: `pnpm --filter @agent2026/shared exec tsc --noEmit`  
Expected: exit 0

- [ ] **Step 4: Commit**

```bash
git add packages/shared/src/memory-browser.ts packages/shared/src/api.ts packages/shared/src/index.ts
git commit -m "$(cat <<'EOF'
feat(shared): add memory browser view types

EOF
)"
```

---

### Task 2: browse constants + URI guard + list/read

**Files:**
- Modify: `packages/server/src/memory/constants.ts`
- Create: `packages/server/src/memory/browse-openviking.ts`
- Create: `packages/server/src/memory/browse-openviking.test.ts`

**Interfaces:**
- Consumes: shared view types; `OPENVIKING_SERVER_NAME`; `ToolPort`
- Produces:
  - `MEMORY_ROOT_URI = "viking://~/memories/"`
  - `assertVikingUri(uri: string): string`（throws `Error` with message `invalid_uri`）
  - `createMemoryBrowser(deps): MemoryBrowser`
  - `MemoryBrowser.listTree(uri?: string): Promise<{ ok: true; view: MemoryTreeView } | { ok: false; status: 502|503; reason: string }>`
  - `MemoryBrowser.readItem(uri: string): Promise<… MemoryItemView …>`

- [ ] **Step 1: Add constants**

```ts
// append to packages/server/src/memory/constants.ts
export const BROWSE_TIMEOUT_MS = 15_000;
export const BROWSE_SEARCH_DEFAULT_LIMIT = 20;
export const BROWSE_SEARCH_MAX_LIMIT = 50;
export const BROWSE_QUERY_MAX_CHARS = 500;
export const MEMORY_ROOT_URI = "viking://~/memories/";
```

- [ ] **Step 2: Write failing tests for URI + list/read**

```ts
// packages/server/src/memory/browse-openviking.test.ts
import { describe, expect, it, vi } from "vitest";
import type { ToolPort } from "@agent2026/core";
import {
  assertVikingUri,
  createMemoryBrowser,
} from "./browse-openviking.js";
import { MEMORY_ROOT_URI } from "./constants.js";

function mockPort(execute: ToolPort["execute"]): ToolPort {
  return { list: () => [], execute };
}

const readyDeps = (port?: ToolPort) => ({
  getOpenVikingStatus: () =>
    ({ status: "ready", enabled: true }) as const,
  getOpenVikingPort: () => port,
});

describe("assertVikingUri", () => {
  it("accepts viking uris", () => {
    expect(assertVikingUri("viking://~/memories/a.md")).toBe(
      "viking://~/memories/a.md",
    );
  });
  it("rejects non-viking and .. segments", () => {
    expect(() => assertVikingUri("http://x")).toThrow(/invalid_uri/);
    expect(() => assertVikingUri("viking://~/memories/../x")).toThrow(
      /invalid_uri/,
    );
  });
});

describe("createMemoryBrowser list/read", () => {
  it("returns 503 when not ready", async () => {
    const b = createMemoryBrowser({
      getOpenVikingStatus: () => ({ status: "stopped", enabled: false }),
      getOpenVikingPort: () => undefined,
    });
    const r = await b.listTree();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(503);
  });

  it("lists via openviking__list and never calls write", async () => {
    const execute = vi.fn(async (name: string) => {
      if (name === "openviking__list") {
        return JSON.stringify([
          { uri: "viking://~/memories/agent2026", name: "agent2026", kind: "dir" },
        ]);
      }
      throw new Error(`unexpected ${name}`);
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.listTree();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.view.uri).toBe(MEMORY_ROOT_URI);
      expect(r.view.nodes[0]?.name).toBe("agent2026");
      expect(r.view.nodes[0]?.kind).toBe("dir");
    }
    expect(execute.mock.calls.map((c) => c[0])).toEqual(["openviking__list"]);
  });

  it("falls back to openviking__ls when list throws", async () => {
    const execute = vi.fn(async (name: string) => {
      if (name === "openviking__list") throw new Error("no list");
      if (name === "openviking__ls") {
        return "- viking://~/memories/agent2026/\n- viking://~/memories/x.md\n";
      }
      throw new Error(`unexpected ${name}`);
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.listTree();
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.view.nodes.length).toBeGreaterThanOrEqual(1);
  });

  it("reads via openviking__read", async () => {
    const uri = "viking://~/memories/agent2026/a.md";
    const execute = vi.fn(async (name: string, args: Record<string, unknown>) => {
      expect(name).toBe("openviking__read");
      expect(args.uri).toBe(uri);
      return "---\nkind: preference\n---\n## do\npnpm\n";
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.readItem(uri);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.view.content).toContain("pnpm");
  });
});
```

- [ ] **Step 3: Run tests — expect FAIL**

Run: `pnpm --filter @agent2026/server exec vitest run src/memory/browse-openviking.test.ts`  
Expected: FAIL（module missing）

- [ ] **Step 4: Implement URI + list/read in `browse-openviking.ts`**

Key pieces（完整文件实现时按此骨架）:

```ts
import type { ToolPort } from "@agent2026/core";
import type {
  MemoryItemView,
  MemoryTreeNode,
  MemoryTreeView,
} from "@agent2026/shared";
import { OPENVIKING_SERVER_NAME } from "../openviking/constants.js";
import {
  BROWSE_TIMEOUT_MS,
  MEMORY_ROOT_URI,
} from "./constants.js";

const LIST_TOOL = `${OPENVIKING_SERVER_NAME}__list`;
const LS_TOOL = `${OPENVIKING_SERVER_NAME}__ls`;
const READ_TOOL = `${OPENVIKING_SERVER_NAME}__read`;
// Task 3 adds FIND/SEARCH/FORGET to the same Set
const ALLOWED = new Set([LIST_TOOL, LS_TOOL, READ_TOOL]);

export function assertVikingUri(uri: string): string {
  const u = uri.trim();
  if (!u.startsWith("viking://")) throw new Error("invalid_uri");
  const pathPart = u.slice("viking://".length);
  if (pathPart.split("/").some((s) => s === "..")) {
    throw new Error("invalid_uri");
  }
  return u;
}

export type MemoryBrowserDeps = {
  getOpenVikingStatus: () => { status: string; enabled: boolean };
  getOpenVikingPort: () => ToolPort | undefined;
};

type Fail = { ok: false; status: 400 | 501 | 502 | 503; reason: string };
type OkTree = { ok: true; view: MemoryTreeView };
type OkItem = { ok: true; view: MemoryItemView };

export type MemoryBrowser = {
  listTree(uri?: string): Promise<OkTree | Fail>;
  readItem(uri: string): Promise<OkItem | Fail>;
  // search + forget added in Task 3
};

function gate(
  deps: MemoryBrowserDeps,
): { port: ToolPort } | Fail {
  const ov = deps.getOpenVikingStatus();
  const port = deps.getOpenVikingPort();
  if (!ov.enabled || ov.status !== "ready" || !port) {
    return { ok: false, status: 503, reason: "openviking_unavailable" };
  }
  return { port };
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<T>((_, rej) => {
        t = setTimeout(() => rej(new Error("browse timeout")), ms);
      }),
    ]);
  } finally {
    if (t) clearTimeout(t);
  }
}

async function executeWhitelisted(
  port: ToolPort,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  if (!ALLOWED.has(name)) {
    throw new Error(`OpenViking browse whitelist rejected tool: ${name}`);
  }
  return port.execute(name, args, {
    sessionId: "memory-browser",
    runId: "memory-browser",
  });
}

function nameFromUri(uri: string): string {
  const trimmed = uri.replace(/\/+$/, "");
  const i = trimmed.lastIndexOf("/");
  return i >= 0 ? trimmed.slice(i + 1) || trimmed : trimmed;
}

function inferKind(uri: string, hint?: string): MemoryTreeNode["kind"] {
  if (hint === "dir" || hint === "file") return hint;
  if (uri.endsWith("/")) return "dir";
  if (/\.[a-z0-9]+$/i.test(nameFromUri(uri))) return "file";
  return "unknown";
}

/** Parse JSON array or bullet lines of viking:// uris into nodes. */
export function parseListToolResult(raw: string): MemoryTreeNode[] {
  const text = raw?.trim() ?? "";
  if (!text || /^error\b/i.test(text)) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .map((row): MemoryTreeNode | null => {
          if (!row || typeof row !== "object") return null;
          const o = row as Record<string, unknown>;
          const uri = typeof o.uri === "string" ? o.uri : undefined;
          if (!uri?.startsWith("viking://")) return null;
          return {
            uri,
            name:
              typeof o.name === "string" && o.name
                ? o.name
                : nameFromUri(uri),
            kind: inferKind(
              uri,
              typeof o.kind === "string" ? o.kind : undefined,
            ),
            preview:
              typeof o.preview === "string" ? o.preview : undefined,
          };
        })
        .filter((n): n is MemoryTreeNode => n !== null);
    }
  } catch {
    /* fall through to line parse */
  }
  const nodes: MemoryTreeNode[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/viking:\/\/[^\s)\]"'<>]+/);
    if (!m) continue;
    const uri = m[0]!.replace(/[.,;]+$/, "");
    nodes.push({
      uri,
      name: nameFromUri(uri),
      kind: inferKind(uri),
    });
  }
  return nodes;
}

export function createMemoryBrowser(deps: MemoryBrowserDeps): MemoryBrowser {
  return {
    async listTree(uri) {
      const g = gate(deps);
      if ("ok" in g && g.ok === false) return g;
      const { port } = g as { port: ToolPort };
      let target: string;
      try {
        target = assertVikingUri(uri?.trim() || MEMORY_ROOT_URI);
      } catch {
        return { ok: false, status: 400, reason: "invalid_uri" };
      }
      try {
        let raw: string;
        try {
          raw = await withTimeout(
            executeWhitelisted(port, LIST_TOOL, { uri: target }),
            BROWSE_TIMEOUT_MS,
          );
        } catch {
          raw = await withTimeout(
            executeWhitelisted(port, LS_TOOL, { uri: target }),
            BROWSE_TIMEOUT_MS,
          );
        }
        return {
          ok: true,
          view: { uri: target, nodes: parseListToolResult(raw) },
        };
      } catch (e) {
        return {
          ok: false,
          status: 502,
          reason: e instanceof Error ? e.message : String(e),
        };
      }
    },

    async readItem(uri) {
      const g = gate(deps);
      if ("ok" in g && g.ok === false) return g;
      const { port } = g as { port: ToolPort };
      let target: string;
      try {
        target = assertVikingUri(uri);
      } catch {
        return { ok: false, status: 400, reason: "invalid_uri" };
      }
      try {
        const content = await withTimeout(
          executeWhitelisted(port, READ_TOOL, { uri: target }),
          BROWSE_TIMEOUT_MS,
        );
        if (/^error\b/i.test(content.trim())) {
          return { ok: false, status: 502, reason: content.trim() };
        }
        return {
          ok: true,
          view: {
            uri: target,
            content,
            contentType: target.endsWith(".md") ? "markdown" : "text",
          },
        };
      } catch (e) {
        return {
          ok: false,
          status: 502,
          reason: e instanceof Error ? e.message : String(e),
        };
      }
    },
  };
}
```

Fix `gate` typing cleanly in real code（discriminated union without awkward casts）.

- [ ] **Step 5: Run tests — expect PASS**

Run: `pnpm --filter @agent2026/server exec vitest run src/memory/browse-openviking.test.ts`  
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/memory/constants.ts packages/server/src/memory/browse-openviking.ts packages/server/src/memory/browse-openviking.test.ts
git commit -m "$(cat <<'EOF'
feat(server): browse OpenViking memory tree and items

EOF
)"
```

---

### Task 3: browse search + forget

**Files:**
- Modify: `packages/server/src/memory/browse-openviking.ts`
- Modify: `packages/server/src/memory/browse-openviking.test.ts`

**Interfaces:**
- Produces:
  - `MemoryBrowser.search(query, limit?): Promise<OkSearch | Fail>`
  - `MemoryBrowser.forget(uri): Promise<{ ok: true; uri } | Fail>`
  - `parseSearchToolResult(raw, limit): MemorySearchHit[]`（尽量抽 `viking://` uri）

- [ ] **Step 1: Append failing tests**

```ts
describe("search + forget", () => {
  it("uses find then search fallback", async () => {
    const execute = vi.fn(async (name: string) => {
      if (name === "openviking__find") return "";
      if (name === "openviking__search") {
        return "- viking://~/memories/agent2026/a.md: prefer pnpm\n";
      }
      throw new Error(name);
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.search("pnpm");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.view.source).toBe("search");
      expect(r.view.hits[0]?.uri).toContain("a.md");
    }
  });

  it("forget calls openviking__forget only", async () => {
    const uri = "viking://~/memories/agent2026/a.md";
    const execute = vi.fn(async (name: string, args: Record<string, unknown>) => {
      expect(name).toBe("openviking__forget");
      expect(args.uri).toBe(uri);
      return "ok";
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.forget(uri);
    expect(r.ok).toBe(true);
  });

  it("rejects write tool even if port exposes it", async () => {
    const execute = vi.fn(async () => "nope");
    const port: ToolPort = {
      list: () => [{ name: "openviking__write" }],
      execute: async (name, args, ctx) => {
        if (name === "openviking__write") return "written";
        return execute(name, args, ctx);
      },
    };
    const b = createMemoryBrowser(readyDeps(port));
    // internal whitelist: attempting list with wrong name is N/A;
    // assert ALLOWED path: forget/search never invoke write
    await b.search("x");
    expect(
      (port.execute as ReturnType<typeof vi.fn>).mock?.calls ?? [],
    );
    // stronger: spy on execute
  });
});
```

Strengthen the write-rejection test: spy `execute`, call `search` + `forget`, assert no call name ends with `__write` or `__remember`.

- [ ] **Step 2: Run — FAIL on missing methods**

- [ ] **Step 3: Implement search/forget**

Add to ALLOWED: `find`, `search`, `forget`.

```ts
async search(queryRaw: string, limitRaw?: number) {
  const g = gate(deps);
  if (!g ok) return g;
  const query = truncateQuery(queryRaw, BROWSE_QUERY_MAX_CHARS); // reuse format-recall.truncateQuery
  if (!query) return { ok: false, status: 400, reason: "missing_query" };
  const limit = Math.min(
    Math.max(1, limitRaw ?? BROWSE_SEARCH_DEFAULT_LIMIT),
    BROWSE_SEARCH_MAX_LIMIT,
  );
  try {
    let source: MemorySearchView["source"] = "empty";
    let hits: MemorySearchHit[] = [];
    try {
      const findRaw = await withTimeout(
        executeWhitelisted(port, FIND_TOOL, { query, limit }),
        BROWSE_TIMEOUT_MS,
      );
      hits = parseSearchToolResult(findRaw, limit);
      if (hits.length) source = "find";
    } catch { /* fall through */ }
    if (hits.length === 0) {
      try {
        const searchRaw = await withTimeout(
          executeWhitelisted(port, SEARCH_TOOL, {
            query,
            mode: "list",
            limit,
          }),
          BROWSE_TIMEOUT_MS,
        );
        hits = parseSearchToolResult(searchRaw, limit);
        if (hits.length) source = "search";
      } catch {
        source = "error";
      }
    }
    return { ok: true, view: { query, hits, source } };
  } catch (e) {
    return { ok: false, status: 502, reason: String(e) };
  }
},

async forget(uri) {
  const g = gate(deps);
  if (!g ok) return g;
  let target: string;
  try { target = assertVikingUri(uri); }
  catch { return { ok: false, status: 400, reason: "invalid_uri" }; }
  try {
    await withTimeout(
      executeWhitelisted(port, FORGET_TOOL, { uri: target }),
      BROWSE_TIMEOUT_MS,
    );
    return { ok: true, uri: target };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/unknown tool|not found|not available/i.test(msg)) {
      return { ok: false, status: 501, reason: "forget_unavailable" };
    }
    return { ok: false, status: 502, reason: msg };
  }
},
```

`parseSearchToolResult`: for each line, extract optional `viking://…` as `uri`, rest as `title`/`snippet`（title = filename or first 80 chars）.

- [ ] **Step 4: Run tests PASS**

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/memory/browse-openviking.ts packages/server/src/memory/browse-openviking.test.ts
git commit -m "$(cat <<'EOF'
feat(server): memory browse search and forget via OV MCP

EOF
)"
```

---

### Task 4: REST routes + app wiring

**Files:**
- Modify: `packages/server/src/routes/memory.ts`
- Modify: `packages/server/src/routes/memory.test.ts`
- Modify: `packages/server/src/app.ts`

**Interfaces:**
- Consumes: `MemoryBrowser` from Task 2–3
- Produces HTTP:
  - `GET /memory/tree?uri=`
  - `GET /memory/item?uri=`
  - `POST /memory/search` body `{ query, limit? }`
  - `DELETE /memory/item` body `{ uri }`

- [ ] **Step 1: Extend route tests（mock browser）**

```ts
import type { MemoryBrowser } from "../memory/browse-openviking.js";

function mockBrowser(partial: Partial<MemoryBrowser>): MemoryBrowser {
  return {
    listTree: async () => ({
      ok: true,
      view: { uri: "viking://~/memories/", nodes: [] },
    }),
    readItem: async () => ({
      ok: true,
      view: { uri: "viking://~/memories/a.md", content: "x" },
    }),
    search: async () => ({
      ok: true,
      view: { query: "q", hits: [], source: "empty" },
    }),
    forget: async (uri) => ({ ok: true, uri }),
    ...partial,
  };
}

it("GET /memory/tree returns nodes", async () => {
  const app = Fastify();
  registerMemoryRoutes(app, {
    memory: /* existing mock consolidator */,
    memoryBrowser: mockBrowser({
      listTree: async () => ({
        ok: true,
        view: {
          uri: "viking://~/memories/",
          nodes: [
            {
              uri: "viking://~/memories/agent2026",
              name: "agent2026",
              kind: "dir",
            },
          ],
        },
      }),
    }),
  });
  const res = await app.inject({ method: "GET", url: "/memory/tree" });
  expect(res.statusCode).toBe(200);
  expect(res.json().nodes[0].name).toBe("agent2026");
});

it("GET /memory/tree maps 503", async () => {
  // listTree returns ok:false status 503 → reply.code(503)
});

it("DELETE /memory/item requires uri", async () => {
  // 400 missing_uri
});
```

Cover: item 200、search 200、forget 200、forget 501.

- [ ] **Step 2: Run — FAIL（memoryBrowser missing）**

- [ ] **Step 3: Wire routes**

```ts
// MemoryRouteDeps += memoryBrowser?: MemoryBrowser;

// helper
async function sendBrowse<T>(
  reply,
  result: { ok: true; view: T } | { ok: true; uri: string } | Fail,
) {
  if (!result.ok) {
    await reply.code(result.status).send({ ok: false, reason: result.reason });
    return;
  }
  if ("view" in result) return result.view;
  return { ok: true as const, uri: result.uri };
}

app.get("/memory/tree", async (req, reply) => {
  if (!deps.memoryBrowser) {
    return reply.code(503).send({ ok: false, reason: "browser_unavailable" });
  }
  const uri = (req.query as { uri?: string }).uri;
  return sendBrowse(reply, await deps.memoryBrowser.listTree(uri));
});

app.get("/memory/item", async (req, reply) => {
  if (!deps.memoryBrowser) {
    return reply.code(503).send({ ok: false, reason: "browser_unavailable" });
  }
  const uri = (req.query as { uri?: string }).uri;
  if (!uri?.trim()) {
    return reply.code(400).send({ ok: false, reason: "missing_uri" });
  }
  return sendBrowse(reply, await deps.memoryBrowser.readItem(uri));
});

app.post("/memory/search", async (req, reply) => {
  if (!deps.memoryBrowser) {
    return reply.code(503).send({ ok: false, reason: "browser_unavailable" });
  }
  const body = (req.body ?? {}) as { query?: string; limit?: number };
  return sendBrowse(
    reply,
    await deps.memoryBrowser.search(body.query ?? "", body.limit),
  );
});

app.delete("/memory/item", async (req, reply) => {
  if (!deps.memoryBrowser) {
    return reply.code(503).send({ ok: false, reason: "browser_unavailable" });
  }
  const uri = (req.body as { uri?: string } | undefined)?.uri;
  if (!uri?.trim()) {
    return reply.code(400).send({ ok: false, reason: "missing_uri" });
  }
  return sendBrowse(reply, await deps.memoryBrowser.forget(uri));
});
```

In `app.ts` next to recaller:

```ts
import { createMemoryBrowser } from "./memory/browse-openviking.js";

const memoryBrowser = createMemoryBrowser({
  getOpenVikingStatus: () => openviking.getStatus(),
  getOpenVikingPort: () => mcp.getPort(OPENVIKING_SERVER_NAME),
});

registerMemoryRoutes(app, {
  memory,
  memoryRecaller,
  memoryBrowser,
  sessionStore,
});
```

（`getStatus` 名称以 `OpenVikingSupervisor` 实际 API 为准——与 recaller 注入同一表达式。）

- [ ] **Step 4: Run memory route + browse tests PASS**

Run: `pnpm --filter @agent2026/server exec vitest run src/routes/memory.test.ts src/memory/browse-openviking.test.ts`

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/routes/memory.ts packages/server/src/routes/memory.test.ts packages/server/src/app.ts
git commit -m "$(cat <<'EOF'
feat(server): expose memory browser REST facade

EOF
)"
```

---

### Task 5: Desktop nav + API + MemoryBrowserPage

**Files:**
- Modify: `apps/desktop/src/stores/ui-store.ts`
- Modify: `apps/desktop/src/components/layout/app-shell.tsx`
- Modify: `apps/desktop/src/App.tsx`
- Modify: `apps/desktop/src/lib/api.ts`
- Create: `apps/desktop/src/components/memory/memory-browser-page.tsx`
- Modify: `apps/desktop/src/styles.css`

**Interfaces:**
- Consumes: REST from Task 4; `useSessionStore` / settings baseUrl 模式（与 `fetchDistillStatus` 相同取 `baseUrl`）
- Produces: usable memory page

- [ ] **Step 1: Enable view**

```ts
// ui-store.ts
export type AppView = "workbench" | "settings" | "memory";
```

```ts
// app-shell.tsx
{ label: "记忆系统", icon: Brain, view: "memory" },
```

```tsx
// App.tsx
import { MemoryBrowserPage } from "@/components/memory/memory-browser-page";

{view === "settings" ? (
  <SettingsPage />
) : view === "memory" ? (
  <MemoryBrowserPage />
) : (
  <Workbench />
)}
```

- [ ] **Step 2: API helpers**

```ts
// api.ts — mirror fetchDistillStatus error style
export async function fetchMemoryTree(baseUrl: string, uri?: string) {
  const q = uri ? `?uri=${encodeURIComponent(uri)}` : "";
  const res = await fetch(`${baseUrl}/memory/tree${q}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error(`memory tree ${res.status}`), {
      status: res.status,
      reason: (body as { reason?: string }).reason,
    });
  }
  return (await res.json()) as MemoryTreeView;
}

export async function fetchMemoryItem(baseUrl: string, uri: string) {
  const res = await fetch(
    `${baseUrl}/memory/item?uri=${encodeURIComponent(uri)}`,
  );
  if (!res.ok) throw new Error(`memory item ${res.status}`);
  return (await res.json()) as MemoryItemView;
}

export async function searchMemory(
  baseUrl: string,
  query: string,
  limit?: number,
) {
  const res = await fetch(`${baseUrl}/memory/search`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, limit }),
  });
  if (!res.ok) throw new Error(`memory search ${res.status}`);
  return (await res.json()) as MemorySearchView;
}

export async function deleteMemoryItem(baseUrl: string, uri: string) {
  const res = await fetch(`${baseUrl}/memory/item`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uri }),
  });
  if (!res.ok) throw new Error(`memory delete ${res.status}`);
  return (await res.json()) as MemoryDeleteResult;
}
```

Resolve `baseUrl` the same way settings/workbench does（`useSessionStore` / config store — copy the existing getter used by `MemorySettingsPanel`）.

- [ ] **Step 3: Implement `MemoryBrowserPage`**

Behavior checklist（实现时对照）:

1. On mount: `fetchMemoryTree()`；若 `status===503` → 空态「OpenViking 未就绪」+ 按钮 `setView("settings")`。  
2. Left: render `nodes` as buttons；click `dir` → set `treeUri`、reload tree、right shows children；click `file` → `fetchMemoryItem`、right shows `<pre>` content（截断 200_000 字符）+「遗忘」。  
3. Search form: submit → `searchMemory` → right mode `search` list；click hit with uri → read item.  
4. Forget: `window.confirm(\`确定遗忘？\n${uri}\`)` → `deleteMemoryItem` → clear selection → reload current `treeUri` → remove hit from search list if present.  
5. Loading/error strings in header or right pane only.

CSS（`styles.css`）建议类名：`.memory-browser`、`.memory-browser-toolbar`、`.memory-browser-split`、`.memory-browser-tree`、`.memory-browser-main`、`.memory-browser-empty` — flex row，树宽 ~240px，沿用现有 `--` 变量与字体，无新卡片阴影体系。

- [ ] **Step 4: Manual sanity（dev）**

Run desktop against local server；click 记忆系统；with OV off see empty；with OV on see tree or empty-tree copy.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/stores/ui-store.ts apps/desktop/src/components/layout/app-shell.tsx apps/desktop/src/App.tsx apps/desktop/src/lib/api.ts apps/desktop/src/components/memory/memory-browser-page.tsx apps/desktop/src/styles.css
git commit -m "$(cat <<'EOF'
feat(desktop): memory browser page with tree search forget

EOF
)"
```

---

### Task 6: learning doc + mark spec implemented

**Files:**
- Create: `docs/learning/P5-MEMORY-BROWSER.md`
- Modify: `docs/superpowers/specs/2026-09-27-memory-browser-design.md` — status → **已实现**；link plan

- [ ] **Step 1: Write learning short note**（门控、四 API、冒烟四步、已知：forget 不刷 recall cache、工具名映射表）

- [ ] **Step 2: Update spec header status**

- [ ] **Step 3: Commit**

```bash
git add docs/learning/P5-MEMORY-BROWSER.md docs/superpowers/specs/2026-09-27-memory-browser-design.md
git commit -m "$(cat <<'EOF'
docs: P5 memory browser learning note and spec status

EOF
)"
```

---

## Spec coverage self-review

| Spec requirement | Task |
|------------------|------|
| Sidebar full page `memory` | 5 |
| Left tree + right detail | 5 |
| REST facade list/read/search/delete | 2–4 |
| find → search fallback | 3 |
| forget + confirm | 3–5 |
| Gate enabled+ready only | 2 |
| No MemoryPort / no write tools | 2–3 |
| shared view types | 1 |
| Unit tests mock ToolPort | 2–4 |
| Smoke / learning | 6 |
| No recall cache clear | Global + 6 note |

**Placeholder scan:** none intentional; Task 3 write-rejection test text tightened in implementation to spy `execute` names.  
**Type consistency:** `MemoryBrowser` result unions use `ok` + `status`/`reason`; routes map `status` to HTTP code; Desktop throws on non-OK.

---

## Manual smoke (after all tasks)

1. OV ready + distill data → 记忆页树 → open `.md`  
2. Search preference keyword → hit  
3. Forget → confirm → gone from tree/search  
4. Disable OV → empty state；workbench chat still works  
