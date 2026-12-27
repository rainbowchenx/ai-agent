import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  SessionInterruptRecord,
  SessionTaskState,
} from "@agent2026/shared";
import { assertSafeSessionId } from "../pi/jsonl-session-store.js";

export function taskStatePath(rootDir: string, sessionId: string): string {
  assertSafeSessionId(sessionId);
  return join(rootDir, `${sessionId}.task.json`);
}

export function interruptPath(rootDir: string, sessionId: string): string {
  assertSafeSessionId(sessionId);
  return join(rootDir, `${sessionId}.interrupt.json`);
}

export async function readTaskState(
  rootDir: string,
  sessionId: string,
): Promise<SessionTaskState | undefined> {
  return readJson(taskStatePath(rootDir, sessionId), isTaskState);
}

export async function writeTaskState(
  rootDir: string,
  sessionId: string,
  state: SessionTaskState,
): Promise<void> {
  await writeJson(taskStatePath(rootDir, sessionId), state);
}

export async function readInterrupt(
  rootDir: string,
  sessionId: string,
): Promise<SessionInterruptRecord | undefined> {
  return readJson(interruptPath(rootDir, sessionId), isInterrupt);
}

export async function writeInterrupt(
  rootDir: string,
  sessionId: string,
  record: SessionInterruptRecord,
): Promise<void> {
  await writeJson(interruptPath(rootDir, sessionId), record);
}

export async function clearInterrupt(
  rootDir: string,
  sessionId: string,
): Promise<void> {
  await unlink(interruptPath(rootDir, sessionId)).catch(() => undefined);
}

export async function deleteTaskSidecars(
  rootDir: string,
  sessionId: string,
): Promise<void> {
  await unlink(taskStatePath(rootDir, sessionId)).catch(() => undefined);
  await unlink(interruptPath(rootDir, sessionId)).catch(() => undefined);
}

export function emptyTaskState(goal = ""): SessionTaskState {
  return {
    goal,
    latestCorrection: "",
    prohibitions: [],
    evidenceIds: [],
    todos: [],
    updatedAt: new Date().toISOString(),
  };
}

export function applyUserConstraint(
  current: SessionTaskState | undefined,
  text: string,
): SessionTaskState {
  const next = current ? { ...current } : emptyTaskState();
  const trimmed = text.trim();
  if (!next.goal) {
    next.goal = trimmed;
  } else if (trimmed && trimmed !== next.goal) {
    next.latestCorrection = trimmed;
  }
  for (const line of trimmed.split(/\r?\n/)) {
    if (/不要|禁止|别再|勿/.test(line) && !next.prohibitions.includes(line.trim())) {
      next.prohibitions.push(line.trim());
    }
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

export function formatTaskConstraints(state: SessionTaskState | undefined): string {
  if (!state || (!state.goal && !state.latestCorrection && state.prohibitions.length === 0)) {
    return "";
  }
  return [
    "当前任务约束（压缩、换模型或继续后仍须遵守）：",
    state.goal ? `目标：${state.goal}` : "",
    state.latestCorrection ? `最新纠正：${state.latestCorrection}` : "",
    state.prohibitions.length > 0
      ? `禁止事项：${state.prohibitions.join("；")}`
      : "",
    state.todos.length > 0 ? `待办：${state.todos.join("；")}` : "",
    state.evidenceIds.length > 0
      ? `证据：${state.evidenceIds.join("、")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function readJson<T>(
  path: string,
  guard: (value: unknown) => value is T,
): Promise<T | undefined> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
    return guard(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function isTaskState(value: unknown): value is SessionTaskState {
  if (!value || typeof value !== "object") {
    return false;
  }
  const state = value as SessionTaskState;
  return typeof state.goal === "string" && typeof state.updatedAt === "string";
}

function isInterrupt(value: unknown): value is SessionInterruptRecord {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as SessionInterruptRecord;
  return typeof record.runId === "string" && typeof record.interruptedAt === "string";
}
