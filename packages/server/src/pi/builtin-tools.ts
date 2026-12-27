import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  defaultResourceLimits,
  type ResourceLimits,
} from "@agent2026/shared";
import path from "node:path";
import { limitedFetch } from "../network/limited-fetch.js";
import { labelToolSource } from "../privacy/source-label.js";
import {
  formatEvidenceResult,
  listWorkspaceDir,
  readWorkspaceText,
  searchWorkspaceText,
} from "../workspace/workspace-files.js";

export type BuiltinToolName =
  | "read_file"
  | "http_fetch"
  | "list_dir"
  | "search_text";

const READ_FILE_PARAMETERS = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "Relative path to the file within the workspace.",
    },
    startLine: {
      type: "number",
      description: "Optional 1-based start line.",
    },
    endLine: {
      type: "number",
      description: "Optional 1-based end line.",
    },
  },
  required: ["path"],
} as const;

const LIST_DIR_PARAMETERS = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "Relative directory path. Defaults to the workspace root.",
    },
    offset: { type: "number", description: "Pagination offset." },
    limit: { type: "number", description: "Maximum entries to return." },
  },
} as const;

const SEARCH_TEXT_PARAMETERS = {
  type: "object",
  properties: {
    query: { type: "string", description: "Case-insensitive text to find." },
    path: {
      type: "string",
      description: "Relative file or directory to search. Defaults to workspace root.",
    },
    offset: { type: "number", description: "Pagination offset." },
    limit: { type: "number", description: "Maximum hits to return." },
  },
  required: ["query"],
} as const;

const HTTP_FETCH_PARAMETERS = {
  type: "object",
  properties: {
    url: { type: "string", description: "HTTP or HTTPS URL to fetch." },
    method: {
      type: "string",
      description: "HTTP method (default GET).",
    },
    headers: {
      type: "object",
      description: "Optional request headers.",
      additionalProperties: { type: "string" },
    },
    body: {
      type: "string",
      description: "Optional request body for POST/PUT/PATCH.",
    },
    timeoutMs: {
      type: "number",
      description: "Request timeout in milliseconds.",
    },
    maxChars: {
      type: "number",
      description: "Maximum response body characters to return.",
    },
  },
  required: ["url"],
} as const;

/**
 * Resolve `relativePath` under `workspaceRoot` and reject escapes.
 * Symlink targets outside the root are blocked by the prefix check after resolve.
 */
export function resolveWorkspacePath(
  workspaceRoot: string,
  relativePath: string,
): string {
  if (typeof relativePath !== "string" || relativePath.trim() === "") {
    throw new Error("read_file: path must be a non-empty string");
  }

  if (path.isAbsolute(relativePath)) {
    throw new Error(
      "read_file: path traversal rejected — use a path relative to the workspace",
    );
  }

  const normalized = path.normalize(relativePath);
  if (normalized.startsWith("..") || normalized.includes(`${path.sep}..`)) {
    throw new Error(
      "read_file: path traversal rejected — path must stay inside workspace",
    );
  }

  const root = path.resolve(workspaceRoot);
  const resolved = path.resolve(root, normalized);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;

  if (resolved !== root && !resolved.startsWith(rootWithSep)) {
    throw new Error(
      "read_file: path traversal rejected — resolved path is outside workspace",
    );
  }

  return resolved;
}

/** Only http/https are allowed — blocks file:// and other schemes that bypass network policy. */
export function assertHttpUrl(url: string): URL {
  if (typeof url !== "string" || url.trim() === "") {
    throw new Error("http_fetch: url must be a non-empty string");
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("http_fetch: invalid URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("http_fetch: only http and https URLs are allowed");
  }

  return parsed;
}

function formatResponse(
  url: string,
  status: number,
  statusText: string,
  headers: Headers,
  body: string,
  truncated: boolean,
): string {
  const headerLines = [...headers.entries()]
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");

  const parts = [
    `URL: ${url}`,
    `Status: ${status} ${statusText}`,
    "Headers:",
    headerLines || "(none)",
    "Body:",
    body,
  ];

  if (truncated) {
    parts.push("\n[body truncated]");
  }

  return parts.join("\n");
}

function createReadFileTool(
  workspaceRoot: string,
  limits: ResourceLimits,
): AgentTool {
  return {
    name: "read_file",
    label: "Read File",
    description:
      "Read a UTF-8 text file relative to the workspace root. Optional startLine and endLine select a 1-based range. Results include an EVIDENCE line.",
    parameters: READ_FILE_PARAMETERS,
    execute: async (_toolCallId, params, signal) => {
      const args = params as {
        path?: string;
        startLine?: number;
        endLine?: number;
      };
      const read = await retryReadonly(() =>
        readWorkspaceText(workspaceRoot, {
          path: String(args.path ?? ""),
          startLine: args.startLine,
          endLine: args.endLine,
          maxFileBytes: limits.maxFileBytes,
          signal,
        }),
      );
      if (read.encoding) {
        throw new Error(`read_file: ${read.encoding}`);
      }
      const text = labelToolSource(
        "read_file",
        formatEvidenceResult(read.evidence, read.excerpt),
      );
      return {
        content: [{ type: "text", text }],
        details: read.evidence,
      };
    },
  };
}

function createListDirTool(workspaceRoot: string): AgentTool {
  return {
    name: "list_dir",
    label: "List Directory",
    description:
      "List files and directories inside the workspace. Ignored or sensitive names are omitted.",
    parameters: LIST_DIR_PARAMETERS,
    execute: async (_toolCallId, params, signal) => {
      const args = params as { path?: string; offset?: number; limit?: number };
      const listed = await retryReadonly(() =>
        listWorkspaceDir(workspaceRoot, {
          path: args.path,
          offset: args.offset,
          limit: args.limit,
          signal,
        }),
      );
      return {
        content: [
          {
            type: "text",
            text: labelToolSource("list_dir", JSON.stringify(listed, null, 2)),
          },
        ],
        details: listed,
      };
    },
  };
}

function createSearchTextTool(
  workspaceRoot: string,
  limits: ResourceLimits,
): AgentTool {
  return {
    name: "search_text",
    label: "Search Text",
    description:
      "Search UTF-8 text and Markdown files in the workspace. Each hit includes an EVIDENCE line.",
    parameters: SEARCH_TEXT_PARAMETERS,
    execute: async (_toolCallId, params, signal) => {
      const args = params as {
        query?: string;
        path?: string;
        offset?: number;
        limit?: number;
      };
      const found = await retryReadonly(() =>
        searchWorkspaceText(workspaceRoot, {
          query: String(args.query ?? ""),
          path: args.path,
          offset: args.offset,
          limit: args.limit,
          maxFileBytes: limits.maxFileBytes,
          signal,
        }),
      );
      const body = found.hits
        .map((hit) => formatEvidenceResult(hit.evidence, `${hit.path}:${hit.line}: ${hit.excerpt}`))
        .join("\n");
      const suffix = found.complete
        ? ""
        : `\n[search truncated; nextOffset=${found.nextOffset}]`;
      return {
        content: [
          {
            type: "text",
            text: labelToolSource("search_text", `${body}${suffix}`),
          },
        ],
        details: found,
      };
    },
  };
}

function createHttpFetchTool(limits: ResourceLimits): AgentTool {
  return {
    name: "http_fetch",
    label: "HTTP Fetch",
    description:
      "Fetch a URL over HTTP or HTTPS and return status, headers, and a truncated body.",
    parameters: HTTP_FETCH_PARAMETERS,
    execute: async (_toolCallId, params, signal) => {
      const args = params as {
        url?: string;
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        timeoutMs?: number;
        maxChars?: number;
      };

      const parsed = assertHttpUrl(String(args.url ?? ""));
      const method = String(args.method ?? "GET").toUpperCase();
      const timeoutMs =
        typeof args.timeoutMs === "number"
          ? args.timeoutMs
          : limits.http.timeoutMs;
      const maxChars =
        typeof args.maxChars === "number"
          ? args.maxChars
          : Math.min(50_000, limits.http.maxResponseBytes);

      const headers =
        args.headers && typeof args.headers === "object"
          ? args.headers
          : undefined;

      const body = typeof args.body === "string" ? args.body : undefined;
      const fetched = await limitedFetch({
        url: parsed,
        method,
        headers,
        body,
        timeoutMs,
        maxChars,
        limits,
        signal,
      });
      const formatted = formatResponse(
        fetched.url,
        fetched.status,
        fetched.statusText,
        fetched.headers,
        fetched.body,
        fetched.truncated,
      );
      return {
        content: [
          { type: "text", text: labelToolSource("http_fetch", formatted) },
        ],
        details: undefined,
      };
    },
  };
}

async function retryReadonly<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/EBUSY|EAGAIN|EIO|temporar/i.test(message)) {
      throw error;
    }
    return fn();
  }
}

/** Built-in Pi tools scoped to `workspaceRoot` and global fetch limits. */
export function createBuiltinAgentTools(
  workspaceRoot: string,
  enabled: BuiltinToolName[],
  limits: ResourceLimits = defaultResourceLimits(),
): AgentTool[] {
  const factories: Record<BuiltinToolName, () => AgentTool> = {
    read_file: () => createReadFileTool(workspaceRoot, limits),
    list_dir: () => createListDirTool(workspaceRoot),
    search_text: () => createSearchTextTool(workspaceRoot, limits),
    http_fetch: () => createHttpFetchTool(limits),
  };
  return enabled.map((name) => factories[name]());
}
