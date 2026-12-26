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

  it("maps legacy tool results to the assistant tool name", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-mig-tool-"));
    const db = openSqlite(join(dir, "data.sqlite"));
    const sqlite = new SqliteSessionStore(db);
    const created = await sqlite.create({ title: "tools" });
    await sqlite.appendMessage(created.id, { role: "user", content: "read" });
    await sqlite.appendMessage(created.id, {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.txt" } }],
    });
    await sqlite.appendMessage(created.id, {
      role: "tool",
      toolCallId: "c1",
      content: "file-body",
    });
    const jsonl = new JsonlPiSessionStore(join(dir, "pi-sessions"));
    const markerPath = join(dir, "pi-sessions", ".migrated-from-sqlite.json");

    await migrateSqliteSessions({ sqlite, jsonl, markerPath });
    const messages = await jsonl.getMessages(created.id);
    expect(messages[2]).toMatchObject({
      role: "toolResult",
      toolCallId: "c1",
      toolName: "read_file",
    });
    db.close();
  });

  it("does not overwrite an existing JSONL session when the marker is missing", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-mig-keep-"));
    const db = openSqlite(join(dir, "data.sqlite"));
    const sqlite = new SqliteSessionStore(db);
    const created = await sqlite.create({ title: "old" });
    await sqlite.appendMessage(created.id, { role: "user", content: "legacy" });
    const jsonl = new JsonlPiSessionStore(join(dir, "pi-sessions"));
    await jsonl.create({ id: created.id, title: "kept" });
    await jsonl.appendMessages(created.id, [
      { role: "user", content: "already-migrated", timestamp: Date.now() },
    ]);
    const markerPath = join(dir, "pi-sessions", ".migrated-from-sqlite.json");

    const result = await migrateSqliteSessions({ sqlite, jsonl, markerPath });
    expect(result.migrated).toBe(0);
    expect(await jsonl.getMessages(created.id)).toMatchObject([
      { role: "user", content: "already-migrated" },
    ]);
    db.close();
  });
});
