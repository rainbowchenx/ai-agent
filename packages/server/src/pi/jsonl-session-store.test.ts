// packages/server/src/pi/jsonl-session-store.test.ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JsonlPiSessionStore } from "./jsonl-session-store.js";

describe("JsonlPiSessionStore", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("creates lists and round-trips messages", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "hello" });
    await store.appendMessages(id, [
      { role: "user", content: "hi", timestamp: Date.now() },
    ]);
    const listed = await store.list();
    expect(listed.map((s) => s.id)).toContain(id);
    const messages = await store.getMessages(id);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: "user", content: "hi" });
  });
});