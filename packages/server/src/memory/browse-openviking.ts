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
  };
}
