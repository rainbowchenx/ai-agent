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
});