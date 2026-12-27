import { createHash } from "node:crypto";
import { open, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { isSensitiveFileName } from "./workspace-trust.js";

const IGNORED_NAMES = new Set([
  ".git",
  "node_modules",
  "dist",
  "out",
  "coverage",
  ".turbo",
  "test-results",
  "playwright-report",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
]);
const MENTION_VISIT_LIMIT = 4000;
const TEXT_EXTENSIONS = new Set([".txt", ".md", ".markdown"]);
const DEFAULT_LIST_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_READ_CHARS = 80_000;
const DEFAULT_MAX_FILE_BYTES = 1_048_576;

export type WorkspaceListEntry = {
  path: string;
  kind: "file" | "directory";
};

export type WorkspaceListResult = {
  path: string;
  entries: WorkspaceListEntry[];
  complete: boolean;
  nextOffset?: number;
};

export type WorkspaceSearchHit = {
  path: string;
  line: number;
  excerpt: string;
  evidence: ReturnType<typeof createEvidence>;
};

export type WorkspaceSearchResult = {
  query: string;
  hits: WorkspaceSearchHit[];
  complete: boolean;
  nextOffset?: number;
};

export type WorkspaceReadResult = {
  path: string;
  excerpt: string;
  startLine: number;
  endLine: number;
  version: string;
  complete: boolean;
  encoding?: string;
  evidence: ReturnType<typeof createEvidence>;
};

export function hashContent(text: string): string {
  return `sha256:${createHash("sha256").update(text).digest("hex")}`;
}

export function createEvidence(input: {
  path: string;
  version: string;
  startLine: number;
  endLine: number;
  complete: boolean;
  excerpt: string;
}) {
  const sourceId = `src_${createHash("sha256")
    .update(
      `${input.path}\n${input.version}\n${input.startLine}\n${input.endLine}`,
    )
    .digest("hex")
    .slice(0, 12)}`;
  return { sourceId, ...input };
}

export function formatEvidenceResult(
  evidence: ReturnType<typeof createEvidence>,
  body: string,
): string {
  return `EVIDENCE ${JSON.stringify(evidence)}\n${body}`;
}

export function isIgnoredName(name: string): boolean {
  return IGNORED_NAMES.has(name) || isSensitiveFileName(name);
}

export async function resolveSafeWorkspacePath(
  workspaceRoot: string,
  relativePath: string,
  label = "workspace",
): Promise<{ relativePath: string; absolutePath: string }> {
  if (typeof relativePath !== "string" || relativePath.trim() === "") {
    throw new Error(`${label}: path must be a non-empty string`);
  }
  if (path.isAbsolute(relativePath)) {
    throw new Error(
      `${label}: path traversal rejected — use a path relative to the workspace`,
    );
  }
  const normalized = path.normalize(relativePath);
  if (normalized.startsWith("..") || normalized.includes(`${path.sep}..`)) {
    throw new Error(
      `${label}: path traversal rejected — path must stay inside workspace`,
    );
  }
  const root = path.resolve(workspaceRoot);
  const resolved = path.resolve(root, normalized);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (resolved !== root && !resolved.startsWith(rootWithSep)) {
    throw new Error(
      `${label}: path traversal rejected — resolved path is outside workspace`,
    );
  }
  const realRoot = await realpath(workspaceRoot);
  const realTarget = await realpath(resolved);
  const realRootWithSep = realRoot.endsWith(path.sep)
    ? realRoot
    : realRoot + path.sep;
  if (realTarget !== realRoot && !realTarget.startsWith(realRootWithSep)) {
    throw new Error(
      `${label}: path traversal rejected — resolved path is outside workspace`,
    );
  }
  const relative = path.relative(realRoot, realTarget).split(path.sep).join("/");
  return {
    relativePath: relative === "" ? "." : relative,
    absolutePath: realTarget,
  };
}

export async function listWorkspaceDir(
  workspaceRoot: string,
  input: { path?: string; offset?: number; limit?: number; signal?: AbortSignal },
): Promise<WorkspaceListResult> {
  throwIfAborted(input.signal);
  const relative = input.path?.trim() || ".";
  const resolved = await resolveSafeWorkspacePath(workspaceRoot, relative, "list_dir");
  const info = await stat(resolved.absolutePath);
  if (!info.isDirectory()) {
    throw new Error("list_dir: path must be a directory");
  }
  const names = (await readdir(resolved.absolutePath)).sort();
  const entries: WorkspaceListEntry[] = [];
  for (const name of names) {
    throwIfAborted(input.signal);
    if (isIgnoredName(name)) {
      continue;
    }
    const childAbs = path.join(resolved.absolutePath, name);
    const contained = await containedRealPath(workspaceRoot, childAbs);
    if (!contained) {
      continue;
    }
    const childStat = await stat(contained);
    const childRel =
      resolved.relativePath === "."
        ? name
        : `${resolved.relativePath}/${name}`;
    entries.push({
      path: childRel,
      kind: childStat.isDirectory() ? "directory" : "file",
    });
  }
  return paginate(entries, input.offset, input.limit ?? DEFAULT_LIST_LIMIT, (page, complete, nextOffset) => ({
    path: resolved.relativePath,
    entries: page,
    complete,
    ...(nextOffset !== undefined ? { nextOffset } : {}),
  }));
}

export async function searchWorkspaceText(
  workspaceRoot: string,
  input: {
    query: string;
    path?: string;
    offset?: number;
    limit?: number;
    maxFileBytes?: number;
    signal?: AbortSignal;
  },
): Promise<WorkspaceSearchResult> {
  const query = input.query.trim();
  if (!query) {
    throw new Error("search_text: query must be a non-empty string");
  }
  const start = await resolveSafeWorkspacePath(
    workspaceRoot,
    input.path?.trim() || ".",
    "search_text",
  );
  const hits: WorkspaceSearchHit[] = [];
  await walkTextFiles(
    workspaceRoot,
    start.absolutePath,
    start.relativePath,
    input.signal,
    async (file) => {
      const read = await readUtf8(
        file.absolutePath,
        input.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
        input.signal,
      );
      if (!read.ok) {
        return;
      }
      const lines = splitLines(read.text);
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? "";
        if (!line.toLowerCase().includes(query.toLowerCase())) {
          continue;
        }
        const version = hashContent(read.text);
        hits.push({
          path: file.relativePath,
          line: index + 1,
          excerpt: line,
          evidence: createEvidence({
            path: file.relativePath,
            version,
            startLine: index + 1,
            endLine: index + 1,
            complete: read.complete,
            excerpt: line,
          }),
        });
      }
    },
  );
  return paginate(hits, input.offset, input.limit ?? DEFAULT_SEARCH_LIMIT, (page, complete, nextOffset) => ({
    query,
    hits: page,
    complete,
    ...(nextOffset !== undefined ? { nextOffset } : {}),
  }));
}

export type WorkspaceFileHit = {
  path: string;
  kind: "file";
};

export async function searchWorkspaceFiles(
  workspaceRoot: string,
  input: { query?: string; limit?: number; signal?: AbortSignal },
): Promise<{ files: WorkspaceFileHit[]; complete: boolean }> {
  const query = (input.query ?? "").trim().toLowerCase();
  const limit = Math.max(1, Math.floor(input.limit ?? 40));
  const files: WorkspaceFileHit[] = [];
  await walkWorkspaceFiles(
    workspaceRoot,
    workspaceRoot,
    ".",
    input.signal,
    { remaining: MENTION_VISIT_LIMIT },
    async (file) => {
      if (query && !file.relativePath.toLowerCase().includes(query)) {
        return false;
      }
      files.push({ path: file.relativePath, kind: "file" });
      return files.length >= limit;
    },
  );
  files.sort((a, b) => a.path.localeCompare(b.path));
  return {
    files,
    complete: files.length < limit,
  };
}

export async function readWorkspaceText(
  workspaceRoot: string,
  input: {
    path: string;
    startLine?: number;
    endLine?: number;
    maxFileBytes?: number;
    signal?: AbortSignal;
  },
): Promise<WorkspaceReadResult> {
  throwIfAborted(input.signal);
  const resolved = await resolveSafeWorkspacePath(
    workspaceRoot,
    input.path,
    "read_file",
  );
  if (isSensitiveFileName(path.basename(resolved.absolutePath))) {
    throw new Error("read_file: sensitive file rejected");
  }
  const read = await readUtf8(
    resolved.absolutePath,
    input.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
    input.signal,
  );
  if (!read.ok) {
    const evidence = createEvidence({
      path: resolved.relativePath,
      version: "sha256:invalid",
      startLine: 1,
      endLine: 1,
      complete: false,
      excerpt: "",
    });
    return {
      path: resolved.relativePath,
      excerpt: "",
      startLine: 1,
      endLine: 1,
      version: evidence.version,
      complete: false,
      encoding: "文件不是有效的 UTF-8 文本",
      evidence,
    };
  }
  const lines = splitLines(read.text);
  const startLine = clampLine(input.startLine ?? 1, lines.length);
  const endLine = clampLine(input.endLine ?? lines.length, lines.length);
  const from = Math.min(startLine, endLine);
  const to = Math.max(startLine, endLine);
  let excerpt = lines.slice(from - 1, to).join("\n");
  let complete = read.complete;
  if (excerpt.length > MAX_READ_CHARS) {
    excerpt = excerpt.slice(0, MAX_READ_CHARS);
    complete = false;
  }
  const version = hashContent(read.text);
  const evidence = createEvidence({
    path: resolved.relativePath,
    version,
    startLine: from,
    endLine: to,
    complete,
    excerpt,
  });
  return {
    path: resolved.relativePath,
    excerpt,
    startLine: from,
    endLine: to,
    version,
    complete,
    evidence,
  };
}

async function walkWorkspaceFiles(
  workspaceRoot: string,
  absolutePath: string,
  relativePath: string,
  signal: AbortSignal | undefined,
  budget: { remaining: number },
  visit: (file: {
    absolutePath: string;
    relativePath: string;
  }) => Promise<boolean>,
): Promise<boolean> {
  throwIfAborted(signal);
  if (budget.remaining <= 0) {
    return true;
  }
  const contained = await containedRealPath(workspaceRoot, absolutePath);
  if (!contained) {
    return false;
  }
  const info = await stat(contained);
  if (info.isFile()) {
    if (isSensitiveFileName(path.basename(contained))) {
      return false;
    }
    budget.remaining -= 1;
    return visit({ absolutePath: contained, relativePath });
  }
  const entries = (await readdir(contained, { withFileTypes: true })).sort(
    (left, right) => left.name.localeCompare(right.name),
  );
  const directories: Array<{ abs: string; rel: string }> = [];
  for (const entry of entries) {
    if (budget.remaining <= 0) {
      return true;
    }
    if (isIgnoredName(entry.name)) {
      continue;
    }
    const childAbs = path.join(contained, entry.name);
    const childRel =
      relativePath === "." ? entry.name : `${relativePath}/${entry.name}`;
    if (entry.isFile()) {
      if (isSensitiveFileName(entry.name)) {
        continue;
      }
      const childContained = await containedRealPath(workspaceRoot, childAbs);
      if (!childContained) {
        continue;
      }
      budget.remaining -= 1;
      if (await visit({ absolutePath: childContained, relativePath: childRel })) {
        return true;
      }
      continue;
    }
    if (entry.isDirectory()) {
      directories.push({ abs: childAbs, rel: childRel });
      continue;
    }
    if (entry.isSymbolicLink()) {
      const childContained = await containedRealPath(workspaceRoot, childAbs);
      if (!childContained) {
        continue;
      }
      const childStat = await stat(childContained);
      if (childStat.isFile()) {
        if (isSensitiveFileName(entry.name)) {
          continue;
        }
        budget.remaining -= 1;
        if (await visit({ absolutePath: childContained, relativePath: childRel })) {
          return true;
        }
      } else if (childStat.isDirectory()) {
        directories.push({ abs: childContained, rel: childRel });
      }
    }
  }
  for (const directory of directories) {
    if (
      await walkWorkspaceFiles(
        workspaceRoot,
        directory.abs,
        directory.rel,
        signal,
        budget,
        visit,
      )
    ) {
      return true;
    }
  }
  return false;
}

async function walkTextFiles(
  workspaceRoot: string,
  absolutePath: string,
  relativePath: string,
  signal: AbortSignal | undefined,
  visit: (file: { absolutePath: string; relativePath: string }) => Promise<void>,
): Promise<void> {
  throwIfAborted(signal);
  const contained = await containedRealPath(workspaceRoot, absolutePath);
  if (!contained) {
    return;
  }
  const info = await stat(contained);
  if (info.isFile()) {
    if (!isTextFile(contained) || isSensitiveFileName(path.basename(contained))) {
      return;
    }
    await visit({ absolutePath: contained, relativePath });
    return;
  }
  const names = await readdir(contained);
  for (const name of names) {
    if (isIgnoredName(name)) {
      continue;
    }
    const childRel =
      relativePath === "." ? name : `${relativePath}/${name}`;
    await walkTextFiles(
      workspaceRoot,
      path.join(contained, name),
      childRel,
      signal,
      visit,
    );
  }
}

async function containedRealPath(
  workspaceRoot: string,
  absolutePath: string,
): Promise<string | null> {
  try {
    const realRoot = await realpath(workspaceRoot);
    const realTarget = await realpath(absolutePath);
    const realRootWithSep = realRoot.endsWith(path.sep)
      ? realRoot
      : realRoot + path.sep;
    if (realTarget !== realRoot && !realTarget.startsWith(realRootWithSep)) {
      return null;
    }
    return realTarget;
  } catch {
    return null;
  }
}

async function readUtf8(
  absolutePath: string,
  maxFileBytes: number,
  signal?: AbortSignal,
): Promise<{ ok: true; text: string; complete: boolean } | { ok: false }> {
  throwIfAborted(signal);
  const info = await stat(absolutePath);
  const bytesToRead = Math.min(info.size, Math.max(1, maxFileBytes));
  const handle = await open(absolutePath, "r");
  try {
    throwIfAborted(signal);
    const buffer = Buffer.alloc(bytesToRead);
    const { bytesRead } = await handle.read(buffer, 0, bytesToRead, 0);
    throwIfAborted(signal);
    const slice = buffer.subarray(0, bytesRead);
    const decoded = decodeUtf8Prefix(slice, info.size > bytesRead);
    if (!decoded) {
      return { ok: false };
    }
    return {
      ok: true,
      text: decoded,
      complete: info.size <= bytesRead && decoded.length <= MAX_READ_CHARS,
    };
  } finally {
    await handle.close();
  }
}

function decodeUtf8Prefix(buffer: Buffer, truncated: boolean): string | null {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const minEnd = truncated ? Math.max(0, buffer.length - 3) : buffer.length;
  for (let end = buffer.length; end >= minEnd; end -= 1) {
    try {
      return decoder.decode(buffer.subarray(0, end));
    } catch {
      if (!truncated) {
        return null;
      }
    }
  }
  return truncated ? "" : null;
}

function isTextFile(filePath: string): boolean {
  return TEXT_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function splitLines(text: string): string[] {
  if (text.length === 0) {
    return [""];
  }
  return text.replace(/\n$/, "").split(/\r?\n/);
}

function clampLine(value: number, total: number): number {
  if (!Number.isFinite(value) || value < 1) {
    return 1;
  }
  return Math.min(Math.floor(value), Math.max(total, 1));
}

function paginate<T, R>(
  items: T[],
  offset: number | undefined,
  limit: number,
  wrap: (page: T[], complete: boolean, nextOffset?: number) => R,
): R {
  const start = Math.max(0, Math.floor(offset ?? 0));
  const size = Math.max(1, Math.floor(limit));
  const page = items.slice(start, start + size);
  const next = start + page.length;
  const complete = next >= items.length;
  return wrap(page, complete, complete ? undefined : next);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const error = new Error("Operation aborted");
    error.name = "AbortError";
    throw error;
  }
}
