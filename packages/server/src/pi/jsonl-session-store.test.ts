import { mkdtemp, rm, writeFile } from "node:fs/promises";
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

  it("lists remaining sessions when one JSONL file is corrupt", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-corrupt-"));
    const store = new JsonlPiSessionStore(dir);
    const good = await store.create({ title: "good" });
    await writeFile(join(dir, "broken.jsonl"), "{not-json\n", "utf8");

    const listed = await store.list();
    expect(listed.map((session) => session.id)).toEqual([good.id]);
  });

  it("does not lose messages when appends run concurrently", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-lock-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "concurrent" });

    await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        store.appendMessages(id, [
          { role: "user", content: `msg-${index}`, timestamp: Date.now() },
        ]),
      ),
    );

    const messages = await store.getMessages(id);
    expect(messages).toHaveLength(20);
    expect(messages.map((message) => message.content).sort()).toEqual(
      Array.from({ length: 20 }, (_, index) => `msg-${index}`).sort(),
    );
  });

  it("removeMessageById drops only the matching JSONL row", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-remove-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "remove" });
    await store.appendMessages(id, [
      { role: "user", content: "keep", timestamp: Date.now() },
      { role: "assistant", content: "ok", timestamp: Date.now() },
    ]);
    const [dropId] = await store.appendMessages(id, [
      { role: "user", content: "drop", timestamp: Date.now() },
    ]);
    await store.removeMessageById(id, dropId!);
    const messages = await store.getMessages(id);
    expect(messages.map((message) => message.content)).toEqual(["keep", "ok"]);
  });

  it("replaceMessages rewrites the session transcript in the given order", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-replace-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "replace" });
    await store.appendMessages(id, [
      { role: "user", content: "start", timestamp: Date.now() },
      { role: "user", content: "steer", timestamp: Date.now() },
      { role: "assistant", content: "first", timestamp: Date.now() },
    ]);
    await store.replaceMessages(id, [
      { role: "user", content: "start", timestamp: Date.now() },
      { role: "assistant", content: "first", timestamp: Date.now() },
      { role: "user", content: "steer", timestamp: Date.now() },
      { role: "assistant", content: "second", timestamp: Date.now() },
    ]);
    const messages = await store.getMessages(id);
    expect(messages.map((message) => message.content)).toEqual([
      "start",
      "first",
      "steer",
      "second",
    ]);
  });

  it("updateTitle writes the new title and refreshes updatedAt", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-rename-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "old" });
    const before = await store.get(id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const updated = await store.updateTitle(id, "new");
    expect(updated.title).toBe("new");
    expect(updated.updatedAt.getTime()).toBeGreaterThan(
      before!.updatedAt.getTime(),
    );
    const listed = await store.list();
    expect(listed[0]?.title).toBe("new");
    const messages = await store.getMessages(id);
    expect(messages).toEqual([]);
  });

  it("updateTitle drops an empty title", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-rename-empty-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "named" });
    const updated = await store.updateTitle(id, undefined);
    expect(updated.title).toBeUndefined();
    expect((await store.get(id))?.title).toBeUndefined();
  });

  it("pins a session to the top of the list without rewriting the transcript", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-pin-"));
    const store = new JsonlPiSessionStore(dir);
    const older = await store.create({ title: "older" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const newer = await store.create({ title: "newer" });
    await store.appendMessages(older.id, [
      { role: "user", content: "keep", timestamp: Date.now() },
    ]);
    const pinned = await store.updateFlags(older.id, { pinned: true });
    expect(pinned.pinned).toBe(true);
    expect((await store.list()).map((session) => session.id)).toEqual([
      older.id,
      newer.id,
    ]);
    expect((await store.getMessages(older.id)).map((message) => message.content)).toEqual([
      "keep",
    ]);
  });

  it("archives a session and can restore it", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-archive-"));
    const store = new JsonlPiSessionStore(dir);
    const { id } = await store.create({ title: "archive-me" });
    const archived = await store.updateFlags(id, { archived: true });
    expect(archived.archived).toBe(true);
    const restored = await store.updateFlags(id, { archived: false });
    expect(restored.archived).toBeUndefined();
  });

  it("delete removes the JSONL file so get and list miss it", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-delete-"));
    const store = new JsonlPiSessionStore(dir);
    const keep = await store.create({ title: "keep" });
    const drop = await store.create({ title: "drop" });
    expect(await store.delete(drop.id)).toBe(true);
    expect(await store.get(drop.id)).toBeUndefined();
    expect((await store.list()).map((session) => session.id)).toEqual([keep.id]);
    expect(await store.delete(drop.id)).toBe(false);
  });

  it("rejects session ids that are not safe filesystem tokens", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-sess-id-"));
    const store = new JsonlPiSessionStore(dir);

    await expect(store.get("../../config")).rejects.toThrow(/session id/i);
    await expect(store.get("..%2F..%2Fconfig")).rejects.toThrow(/session id/i);
    await expect(
      store.create({ id: "../escape" }),
    ).rejects.toThrow(/session id/i);
  });
});
