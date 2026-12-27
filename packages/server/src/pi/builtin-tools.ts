import type { AgentTool } from "@earendil-works/pi-agent-core";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { isSensitiveFileName } from "../workspace/workspace-trust.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_CHARS = 50_000;

export type BuiltinToolName = "read_file" | "http_fetch";

const READ_FILE_PARAMETERS = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "Relative path to the file within the workspace.",
    },
  },
  required: ["path"],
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

function createReadFileTool(workspaceRoot: string): AgentTool {
  return {
    name: "read_file",
    label: "Read File",
    description: "Read a UTF-8 text file relative to the workspace root.",
    parameters: READ_FILE_PARAMETERS,
    execute: async (_toolCallId, params) => {
      const relativePath = String((params as { path?: string }).path ?? "");
      const filePath = resolveWorkspacePath(workspaceRoot, relativePath);
      if (isSensitiveFileName(path.basename(filePath))) {
        throw new Error("read_file: sensitive file rejected");
      }
      const realRoot = await realpath(workspaceRoot);
      const realFile = await realpath(filePath);
      const rootWithSep = realRoot.endsWith(path.sep)
        ? realRoot
        : realRoot + path.sep;
      if (realFile !== realRoot && !realFile.startsWith(rootWithSep)) {
        throw new Error(
          "read_file: path traversal rejected — resolved path is outside workspace",
        );
      }
      const content = await readFile(realFile, "utf8");
      return {
        content: [{ type: "text", text: content }],
        details: undefined,
      };
    },
  };
}

function createHttpFetchTool(): AgentTool {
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
          : DEFAULT_TIMEOUT_MS;
      const maxChars =
        typeof args.maxChars === "number"
          ? args.maxChars
          : DEFAULT_MAX_CHARS;

      const headers =
        args.headers && typeof args.headers === "object"
          ? args.headers
          : undefined;

      const body = typeof args.body === "string" ? args.body : undefined;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort);

      try {
        const response = await fetch(parsed.toString(), {
          method,
          headers,
          body,
          signal: controller.signal,
        });

        const text = await response.text();
        const truncated = text.length > maxChars;
        const clipped = truncated ? text.slice(0, maxChars) : text;

        const formatted = formatResponse(
          parsed.toString(),
          response.status,
          response.statusText,
          response.headers,
          clipped,
          truncated,
        );

        return {
          content: [{ type: "text", text: formatted }],
          details: undefined,
        };
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          if (signal?.aborted) {
            throw error;
          }
          throw new Error(`http_fetch: request timed out after ${timeoutMs}ms`);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}

const TOOL_FACTORIES: Record<
  BuiltinToolName,
  (workspaceRoot: string) => AgentTool
> = {
  read_file: createReadFileTool,
  http_fetch: (_workspaceRoot) => createHttpFetchTool(),
};

/** Built-in Pi tools scoped to `workspaceRoot` (read_file) and global fetch limits (http_fetch). */
export function createBuiltinAgentTools(
  workspaceRoot: string,
  enabled: BuiltinToolName[],
): AgentTool[] {
  return enabled.map((name) => TOOL_FACTORIES[name](workspaceRoot));
}