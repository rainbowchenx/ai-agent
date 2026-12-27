import { mkdirSync } from "node:fs";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import {
  assertSafeSessionId,
  type PiStoredMessageRow,
} from "./jsonl-session-store.js";
import { piMessageContent, projectUsage } from "./project-message.js";
import { dropUnpairedToolCalls } from "./sanitize-messages.js";

export const COMPACT_NOTICE = "已压缩较早上下文，完整记录仍可回看";
export const DEFAULT_CONTEXT_WINDOW = 128000;
export const KEEP_RECENT_TURNS = 4;
export const COMPACT_THRESHOLD = 0.8;

export type SessionCompactState = {
  summary: string;
  compactedThroughMessageId: string;
  keptFromMessageId: string;
  updatedAt: string;
};

export function compactPath(rootDir: string, sessionId: string): string {
  assertSafeSessionId(sessionId);
  return join(rootDir, `${sessionId}.compact.json`);
}

function isCompactState(value: unknown): value is SessionCompactState {
  if (!value || typeof value !== "object") {
    return false;
  }
  const state = value as Record<string, unknown>;
  return (
    typeof state.summary === "string" &&
    typeof state.compactedThroughMessageId === "string" &&
    typeof state.keptFromMessageId === "string" &&
    typeof state.updatedAt === "string"
  );
}

export async function readCompactState(
  rootDir: string,
  sessionId: string,
): Promise<SessionCompactState | undefined> {
  const path = compactPath(rootDir, sessionId);
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return undefined;
    }
    throw error;
  }
  try {
    const parsed: unknown = JSON.parse(content);
    if (!isCompactState(parsed)) {
      throw new Error("Corrupt compact sidecar");
    }
    return parsed;
  } catch (cause) {
    if (cause instanceof Error && cause.message === "Corrupt compact sidecar") {
      throw cause;
    }
    throw new Error("Corrupt compact sidecar", { cause });
  }
}

async function atomicWriteFile(path: string, content: string): Promise<void> {
  const tmp = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await writeFile(tmp, content, "utf8");
  try {
    await rename(tmp, path);
  } catch {
    await unlink(path).catch(() => undefined);
    await rename(tmp, path);
  }
}

export async function writeCompactState(
  rootDir: string,
  sessionId: string,
  state: SessionCompactState,
): Promise<void> {
  mkdirSync(rootDir, { recursive: true });
  await atomicWriteFile(
    compactPath(rootDir, sessionId),
    `${JSON.stringify(state)}\n`,
  );
}

export async function deleteCompactState(
  rootDir: string,
  sessionId: string,
): Promise<void> {
  try {
    await unlink(compactPath(rootDir, sessionId));
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return;
    }
    throw error;
  }
}

function messageChars(message: AgentMessage): number {
  return piMessageContent(message).length;
}

export function estimateContextTokens(messages: AgentMessage[]): number {
  let lastUsageIndex = -1;
  let lastTotal = 0;
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i];
    if (message?.role !== "assistant") {
      continue;
    }
    const usage = projectUsage(message.usage);
    if (!usage) {
      continue;
    }
    lastUsageIndex = i;
    lastTotal = usage.totalTokens;
  }
  if (lastUsageIndex >= 0) {
    const laterChars = messages
      .slice(lastUsageIndex + 1)
      .reduce((sum, message) => sum + messageChars(message), 0);
    return lastTotal + Math.ceil(laterChars / 4);
  }
  const chars = messages.reduce((sum, message) => sum + messageChars(message), 0);
  return Math.ceil(chars / 4);
}

export function contextWindowOrDefault(window?: number): number {
  return typeof window === "number" && window > 0
    ? window
    : DEFAULT_CONTEXT_WINDOW;
}

export function countTurns(rows: PiStoredMessageRow[]): number {
  return rows.filter((row) => row.message.role === "user").length;
}

export function shouldCompact(input: {
  estimatedTokens: number;
  contextWindow?: number;
  turnCount: number;
}): boolean {
  const window = contextWindowOrDefault(input.contextWindow);
  return (
    input.turnCount > KEEP_RECENT_TURNS &&
    input.estimatedTokens >= window * COMPACT_THRESHOLD
  );
}

export function isFailedAssistant(message: AgentMessage): boolean {
  return (
    message.role === "assistant" &&
    (message.stopReason === "error" || Boolean(message.errorMessage))
  );
}

function summaryMessage(summary: string): AgentMessage {
  return {
    role: "user",
    content: `先前对话摘要：\n${summary}`,
    timestamp: Date.now(),
  };
}

function rowIndexById(rows: PiStoredMessageRow[], id: string): number {
  return rows.findIndex((row) => row.id === id);
}

export function isUnfinishedAssistant(message: AgentMessage): boolean {
  return (
    message.role === "assistant" &&
    message.stopReason !== "stop" &&
    !isFailedAssistant(message)
  );
}

export function trimContinueTail(
  messages: AgentMessage[],
  latest: "error" | "stopped",
): AgentMessage[] {
  let next = dropUnpairedToolCalls(messages);
  const last = next.at(-1);
  if (last && isFailedAssistant(last)) {
    next = next.slice(0, -1);
  } else if (latest === "stopped" && last && isUnfinishedAssistant(last)) {
    next = next.slice(0, -1);
  }
  return next;
}

export function buildModelMessages(
  rows: PiStoredMessageRow[],
  compact?: SessionCompactState,
  options?: {
    dropTrailingFailedAssistant?: boolean;
    dropContinueTail?: "error" | "stopped";
    dropUnpairedTools?: boolean;
  },
): AgentMessage[] {
  let start = 0;
  if (compact) {
    start = rowIndexById(rows, compact.keptFromMessageId);
    if (start < 0) {
      throw new Error("Corrupt compact sidecar");
    }
  }
  let kept = rows.slice(start).map((row) => row.message);
  if (options?.dropUnpairedTools || options?.dropContinueTail) {
    kept = dropUnpairedToolCalls(kept);
  }
  if (options?.dropContinueTail) {
    kept = trimContinueTail(kept, options.dropContinueTail);
  } else if (options?.dropTrailingFailedAssistant) {
    const last = kept.at(-1);
    if (last && isFailedAssistant(last)) {
      kept = kept.slice(0, -1);
    }
  }
  return compact ? [summaryMessage(compact.summary), ...kept] : kept;
}

function keepFromIndex(rows: PiStoredMessageRow[]): number | undefined {
  const userIndexes: number[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i]?.message.role === "user") {
      userIndexes.push(i);
    }
  }
  if (userIndexes.length <= KEEP_RECENT_TURNS) {
    return undefined;
  }
  return userIndexes[userIndexes.length - KEEP_RECENT_TURNS];
}

function formatCompactSource(
  rows: PiStoredMessageRow[],
  from: number,
  to: number,
  previousSummary?: string,
): string {
  const parts: string[] = [];
  if (previousSummary) {
    parts.push(`既有摘要:\n${previousSummary}`);
  }
  for (const row of rows.slice(from, to)) {
    parts.push(`${row.message.role}: ${piMessageContent(row.message)}`);
  }
  return parts.join("\n\n");
}

type CompactBuildOptions = {
  dropTrailingFailedAssistant?: boolean;
  dropContinueTail?: "error" | "stopped";
  dropUnpairedTools?: boolean;
};

async function writeCompactSplit(input: {
  rootDir: string;
  sessionId: string;
  rows: PiStoredMessageRow[];
  existing?: SessionCompactState;
  keepIndex: number;
  summarize: (text: string) => Promise<string>;
  buildOptions?: CompactBuildOptions;
}): Promise<{
  compacted: true;
  state: SessionCompactState;
  messages: AgentMessage[];
}> {
  let sourceFrom = 0;
  if (input.existing) {
    sourceFrom = rowIndexById(input.rows, input.existing.keptFromMessageId);
    if (sourceFrom < 0) {
      throw new Error("Corrupt compact sidecar");
    }
  }
  const source = formatCompactSource(
    input.rows,
    sourceFrom,
    input.keepIndex,
    input.existing?.summary,
  );
  const summary = (await input.summarize(source)).trim();
  if (!summary) {
    throw new Error("摘要失败");
  }

  const keptFrom = input.rows[input.keepIndex];
  const compactedThrough = input.rows[input.keepIndex - 1];
  if (!keptFrom || !compactedThrough) {
    throw new Error("Unable to split compact turns");
  }
  const state: SessionCompactState = {
    summary,
    compactedThroughMessageId: compactedThrough.id,
    keptFromMessageId: keptFrom.id,
    updatedAt: new Date().toISOString(),
  };
  await writeCompactState(input.rootDir, input.sessionId, state);
  return {
    compacted: true,
    state,
    messages: buildModelMessages(input.rows, state, input.buildOptions),
  };
}

function canAdvanceKeepWindow(
  rows: PiStoredMessageRow[],
  existing: SessionCompactState | undefined,
  keepIndex: number,
): boolean {
  if (!existing) {
    return true;
  }
  const sourceFrom = rowIndexById(rows, existing.keptFromMessageId);
  if (sourceFrom < 0) {
    throw new Error("Corrupt compact sidecar");
  }
  return keepIndex > sourceFrom;
}

export async function compactIfNeeded(input: {
  rootDir: string;
  sessionId: string;
  rows: PiStoredMessageRow[];
  contextWindow?: number;
  summarize: (text: string) => Promise<string>;
  dropTrailingFailedAssistant?: boolean;
  dropContinueTail?: "error" | "stopped";
  dropUnpairedTools?: boolean;
}): Promise<{
  compacted: boolean;
  state?: SessionCompactState;
  messages: AgentMessage[];
}> {
  const existing = await readCompactState(input.rootDir, input.sessionId);
  const buildOptions: CompactBuildOptions = {
    dropTrailingFailedAssistant: input.dropTrailingFailedAssistant,
    dropContinueTail: input.dropContinueTail,
    dropUnpairedTools: input.dropUnpairedTools,
  };
  const currentMessages = buildModelMessages(input.rows, existing, buildOptions);
  const estimatedTokens = estimateContextTokens(currentMessages);
  if (
    !shouldCompact({
      estimatedTokens,
      contextWindow: input.contextWindow,
      turnCount: countTurns(input.rows),
    })
  ) {
    return {
      compacted: false,
      state: existing,
      messages: currentMessages,
    };
  }

  const keepIndex = keepFromIndex(input.rows);
  if (keepIndex === undefined || keepIndex <= 0) {
    return {
      compacted: false,
      state: existing,
      messages: currentMessages,
    };
  }

  return writeCompactSplit({
    rootDir: input.rootDir,
    sessionId: input.sessionId,
    rows: input.rows,
    existing,
    keepIndex,
    summarize: input.summarize,
    buildOptions,
  });
}

export async function compactNow(input: {
  rootDir: string;
  sessionId: string;
  rows: PiStoredMessageRow[];
  summarize: (text: string) => Promise<string>;
}): Promise<{
  compacted: boolean;
  state?: SessionCompactState;
  messages: AgentMessage[];
}> {
  const existing = await readCompactState(input.rootDir, input.sessionId);
  const currentMessages = buildModelMessages(input.rows, existing, {
    dropUnpairedTools: true,
  });
  const keepIndex = keepFromIndex(input.rows);
  if (
    keepIndex === undefined ||
    keepIndex <= 0 ||
    !canAdvanceKeepWindow(input.rows, existing, keepIndex)
  ) {
    return {
      compacted: false,
      state: existing,
      messages: currentMessages,
    };
  }
  return writeCompactSplit({
    rootDir: input.rootDir,
    sessionId: input.sessionId,
    rows: input.rows,
    existing,
    keepIndex,
    summarize: input.summarize,
    buildOptions: { dropUnpairedTools: true },
  });
}
