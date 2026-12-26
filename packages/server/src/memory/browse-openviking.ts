import type { ToolPort } from "@agent2026/core";
import type {
  MemoryItemView,
  MemorySearchHit,
  MemorySearchView,
  MemoryTreeNode,
  MemoryTreeView,
} from "@agent2026/shared";
import { OPENVIKING_SERVER_NAME } from "../openviking/constants.js";
import {
  BROWSE_QUERY_MAX_CHARS,
  BROWSE_SEARCH_DEFAULT_LIMIT,
  BROWSE_SEARCH_MAX_LIMIT,
  BROWSE_TIMEOUT_MS,
  MEMORY_ROOT_URI,
} from "./constants.js";
import { truncateQuery } from "./format-recall.js";

const LIST_TOOL = `${OPENVIKING_SERVER_NAME}__list`;
const LS_TOOL = `${OPENVIKING_SERVER_NAME}__ls`;
const READ_TOOL = `${OPENVIKING_SERVER_NAME}__read`;
const FIND_TOOL = `${OPENVIKING_SERVER_NAME}__find`;
const SEARCH_TOOL = `${OPENVIKING_SERVER_NAME}__search`;
const FORGET_TOOL = `${OPENVIKING_SERVER_NAME}__forget`;
const ALLOWED = new Set([
  LIST_TOOL,
  LS_TOOL,
  READ_TOOL,
  FIND_TOOL,
  SEARCH_TOOL,
  FORGET_TOOL,
]);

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
type OkSearch = { ok: true; view: MemorySearchView };
type OkForget = { ok: true; uri: string };

export type MemoryBrowser = {
  listTree(uri?: string): Promise<OkTree | Fail>;
  readItem(uri: string): Promise<OkItem | Fail>;
  search(query: string, limit?: number): Promise<OkSearch | Fail>;
  forget(uri: string): Promise<OkForget | Fail>;
};

type GateOk = { ok: true; port: ToolPort };
type GateResult = GateOk | Fail;

function gate(deps: MemoryBrowserDeps): GateResult {
  const ov = deps.getOpenVikingStatus();
  const port = deps.getOpenVikingPort();
  if (!ov.enabled || ov.status !== "ready" || !port) {
    return { ok: false, status: 503, reason: "openviking_unavailable" };
  }
  return { ok: true, port };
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

/** Parse find/search tool text into search hits (prefer viking:// uris). */
export function parseSearchToolResult(
  raw: string,
  limit: number,
): MemorySearchHit[] {
  const text = raw?.trim() ?? "";
  if (!text || /^error\b/i.test(text)) return [];

  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      const hits: MemorySearchHit[] = [];
      for (const row of parsed) {
        if (!row || typeof row !== "object") continue;
        const o = row as Record<string, unknown>;
        const uri =
          typeof o.uri === "string" && o.uri.startsWith("viking://")
            ? o.uri
            : undefined;
        const snippet =
          typeof o.snippet === "string"
            ? o.snippet
            : typeof o.preview === "string"
              ? o.preview
              : typeof o.summary === "string"
                ? o.summary
                : "";
        const title =
          typeof o.title === "string" && o.title
            ? o.title
            : uri
              ? nameFromUri(uri)
              : snippet.slice(0, 80) || "hit";
        hits.push({
          uri,
          title,
          snippet: snippet || title,
          score: typeof o.score === "number" ? o.score : undefined,
        });
        if (hits.length >= limit) break;
      }
      if (hits.length > 0) return hits;
    }
  } catch {
    /* fall through to line parse */
  }

  const hits: MemorySearchHit[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cleaned = trimmed
      .replace(/^[-*•]\s+/, "")
      .replace(/^\d+[.)]\s+/, "");
    if (!cleaned) continue;
    if (/^(found|tree|list|no match|no matching)/i.test(cleaned)) continue;

    const m = cleaned.match(/viking:\/\/[^\s)\]"'<>]+/);
    const uri = m
      ? m[0]!.replace(/[.,;:]+$/, "")
      : undefined;
    let rest = cleaned;
    if (uri) {
      rest = cleaned
        .replace(m![0]!, "")
        .replace(/^[\s:.\-–—]+/, "")
        .trim();
    }
    const title = uri
      ? nameFromUri(uri)
      : cleaned.slice(0, 80);
    const snippet = rest || cleaned;
    hits.push({ uri, title, snippet });
    if (hits.length >= limit) break;
  }
  return hits;
}

export function createMemoryBrowser(deps: MemoryBrowserDeps): MemoryBrowser {
  return {
    async listTree(uri) {
      const g = gate(deps);
      if (!g.ok) return g;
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
            executeWhitelisted(g.port, LIST_TOOL, { uri: target }),
            BROWSE_TIMEOUT_MS,
          );
        } catch {
          raw = await withTimeout(
            executeWhitelisted(g.port, LS_TOOL, { uri: target }),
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
      if (!g.ok) return g;
      let target: string;
      try {
        target = assertVikingUri(uri);
      } catch {
        return { ok: false, status: 400, reason: "invalid_uri" };
      }
      try {
        const content = await withTimeout(
          executeWhitelisted(g.port, READ_TOOL, { uri: target }),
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

    async search(queryRaw, limitRaw) {
      const g = gate(deps);
      if (!g.ok) return g;
      const query = truncateQuery(queryRaw, BROWSE_QUERY_MAX_CHARS);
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
            executeWhitelisted(g.port, FIND_TOOL, { query, limit }),
            BROWSE_TIMEOUT_MS,
          );
          hits = parseSearchToolResult(findRaw, limit);
          if (hits.length) source = "find";
        } catch {
          /* fall through */
        }
        if (hits.length === 0) {
          try {
            const searchRaw = await withTimeout(
              executeWhitelisted(g.port, SEARCH_TOOL, {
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
      if (!g.ok) return g;
      let target: string;
      try {
        target = assertVikingUri(uri);
      } catch {
        return { ok: false, status: 400, reason: "invalid_uri" };
      }
      try {
        const content = await withTimeout(
          executeWhitelisted(g.port, FORGET_TOOL, { uri: target }),
          BROWSE_TIMEOUT_MS,
        );
        if (/^error\b/i.test(content.trim())) {
          return { ok: false, status: 502, reason: content.trim() };
        }
        return { ok: true, uri: target };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/unknown tool|not found|not available/i.test(msg)) {
          return { ok: false, status: 501, reason: "forget_unavailable" };
        }
        return { ok: false, status: 502, reason: msg };
      }
    },
  };
}
