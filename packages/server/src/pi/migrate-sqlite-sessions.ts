import type { AgentMessage as LegacyMessage } from "@agent2026/core";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { Usage } from "@earendil-works/pi-ai";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { SqliteSessionStore } from "../store/sqlite-session-store.js";
import type { JsonlPiSessionStore } from "./jsonl-session-store.js";

export type MigrationMarkerState = {
  done: boolean;
  sessionIds: string[];
};

const MIGRATED_ASSISTANT_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
  },
};

function timestampFromCreatedAt(createdAt?: string): number {
  if (createdAt) {
    const parsed = Date.parse(createdAt);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return Date.now();
}

function mapLegacyMessage(
  message: LegacyMessage,
  createdAt: string | undefined,
  toolNames: Map<string, string>,
): AgentMessage | undefined {
  const timestamp = timestampFromCreatedAt(createdAt);

  switch (message.role) {
    case "system":
      return undefined;
    case "user":
      return { role: "user", content: message.content, timestamp };
    case "tool":
      return {
        role: "toolResult",
        toolCallId: message.toolCallId,
        toolName: toolNames.get(message.toolCallId) ?? "unknown",
        content: [{ type: "text", text: message.content }],
        isError: false,
        timestamp,
      };
    case "assistant": {
      const content: Extract<AgentMessage, { role: "assistant" }>["content"] =
        [];
      if (message.content.length > 0) {
        content.push({ type: "text", text: message.content });
      }
      for (const toolCall of message.toolCalls ?? []) {
        content.push({
          type: "toolCall",
          id: toolCall.id,
          name: toolCall.name,
          arguments: toolCall.arguments,
        });
      }
      const hasToolCalls = (message.toolCalls?.length ?? 0) > 0;
      return {
        role: "assistant",
        content,
        api: "openai-completions",
        provider: "unknown",
        model: "unknown",
        usage: MIGRATED_ASSISTANT_USAGE,
        stopReason: hasToolCalls ? "toolUse" : "stop",
        timestamp,
      };
    }
    default: {
      const _exhaustive: never = message;
      return _exhaustive;
    }
  }
}

async function writeMigrationMarker(
  markerPath: string,
  state: MigrationMarkerState,
): Promise<void> {
  await mkdir(dirname(markerPath), { recursive: true });
  await writeFile(markerPath, JSON.stringify(state), "utf8");
}

export async function readMigrationState(
  markerPath: string,
): Promise<MigrationMarkerState> {
  try {
    const raw = await readFile(markerPath, "utf8");
    const parsed = JSON.parse(raw) as {
      done?: unknown;
      sessionIds?: unknown;
    };
    return {
      done: parsed.done === true,
      sessionIds: Array.isArray(parsed.sessionIds)
        ? parsed.sessionIds.filter((id): id is string => typeof id === "string")
        : [],
    };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return { done: false, sessionIds: [] };
    }
    throw error;
  }
}

export async function migrateSqliteSessions(input: {
  sqlite: SqliteSessionStore;
  jsonl: JsonlPiSessionStore;
  markerPath: string;
}): Promise<{ migrated: number; skipped: number }> {
  const { sqlite, jsonl, markerPath } = input;
  const state = await readMigrationState(markerPath);
  const sessions = await sqlite.list();

  if (state.done) {
    return { migrated: 0, skipped: sessions.length };
  }

  const migratedIds = new Set(state.sessionIds);
  const sessionIds = [...state.sessionIds];
  let migrated = 0;
  let skipped = 0;

  for (const session of sessions) {
    if (migratedIds.has(session.id)) {
      skipped++;
      continue;
    }

    const existing = await jsonl.get(session.id);
    if (existing) {
      const existingMessages = await jsonl.getMessages(session.id);
      if (existingMessages.length > 0) {
        sessionIds.push(session.id);
        migratedIds.add(session.id);
        skipped++;
        await writeMigrationMarker(markerPath, { done: false, sessionIds });
        continue;
      }
    }

    const rows = await sqlite.getMessageRows(session.id);
    const toolNames = new Map<string, string>();
    const messages: AgentMessage[] = [];
    for (const row of rows) {
      if (row.message.role === "assistant") {
        for (const toolCall of row.message.toolCalls ?? []) {
          toolNames.set(toolCall.id, toolCall.name);
        }
      }
      const mapped = mapLegacyMessage(row.message, row.createdAt, toolNames);
      if (mapped) {
        messages.push(mapped);
      }
    }

    if (!existing) {
      await jsonl.create({ id: session.id, title: session.title });
    }
    if (messages.length > 0) {
      await jsonl.appendMessages(session.id, messages);
    }

    sessionIds.push(session.id);
    migratedIds.add(session.id);
    migrated++;
    await writeMigrationMarker(markerPath, { done: false, sessionIds });
  }

  await writeMigrationMarker(markerPath, { done: true, sessionIds });
  return { migrated, skipped };
}