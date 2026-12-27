import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DeleteSessionResponse,
  PatchSessionResponse,
} from "@agent2026/shared";
import { openSqlite } from "../db/sqlite.js";
import type { MemoryRecaller } from "../memory/recaller.js";
import { JsonlPiSessionStore } from "../pi/jsonl-session-store.js";
import { SqliteTracePort } from "../store/sqlite-trace-port.js";
import { RunHub } from "../ws/run-hub.js";
import { registerSessionsRoutes } from "./sessions.js";
import { registerTraceRoutes } from "./traces.js";

describe("session mutation routes", () => {
  let dir = "";
  let db: ReturnType<typeof openSqlite> | undefined;

  afterEach(async () => {
    db?.close();
    db = undefined;
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  async function fresh() {
    dir = await mkdtemp(join(tmpdir(), "sess-routes-"));
    const sessionStore = new JsonlPiSessionStore(join(dir, "pi-sessions"));
    db = openSqlite(join(dir, "data.sqlite"));
    const tracePort = new SqliteTracePort(db);
    const hub = new RunHub();
    const clearSession = vi.fn();
    const memoryRecaller = {
      resolveForRun: async () => "",
      getCache: () => undefined,
      clearSession,
      refresh: async () => ({
        block: "",
        query: "",
        fetchedAt: new Date().toISOString(),
        hitCount: 0,
        source: "empty" as const,
      }),
    } as MemoryRecaller;
    const app = Fastify();
    registerSessionsRoutes(app, {
      sessionStore,
      hub,
      tracePort,
      memoryRecaller,
      workspaceRoot: dir,
    });
    registerTraceRoutes(app, { sessionStore, tracePort });
    return { app, sessionStore, tracePort, hub, clearSession };
  }

  it("PATCH /sessions/:id updates the title", async () => {
    const { app, sessionStore } = await fresh();
    const { id } = await sessionStore.create({ title: "old" });
    const res = await app.inject({
      method: "PATCH",
      url: `/sessions/${id}`,
      payload: { title: "  new  " },
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json<PatchSessionResponse>()).toMatchObject({
      id,
      title: "new",
    });
  });

  it("PATCH /sessions/:id stores a blank title as untitled", async () => {
    const { app, sessionStore } = await fresh();
    const { id } = await sessionStore.create({ title: "named" });
    const res = await app.inject({
      method: "PATCH",
      url: `/sessions/${id}`,
      payload: { title: "   " },
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    const body = res.json<PatchSessionResponse>();
    expect(body.id).toBe(id);
    expect(body.title).toBeUndefined();
  });

  it("PATCH /sessions/:id rejects a missing title field", async () => {
    const { app, sessionStore } = await fresh();
    const { id } = await sessionStore.create({ title: "named" });
    const res = await app.inject({
      method: "PATCH",
      url: `/sessions/${id}`,
      payload: {},
    });
    await app.close();

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "invalid_title" });
  });

  it("PATCH /sessions/:id can pin and archive a session", async () => {
    const { app, sessionStore } = await fresh();
    const { id } = await sessionStore.create({ title: "flags" });
    const pinned = await app.inject({
      method: "PATCH",
      url: `/sessions/${id}`,
      payload: { pinned: true },
    });
    const archived = await app.inject({
      method: "PATCH",
      url: `/sessions/${id}`,
      payload: { archived: true },
    });
    await app.close();

    expect(pinned.statusCode).toBe(200);
    expect(pinned.json<PatchSessionResponse>()).toMatchObject({
      id,
      pinned: true,
    });
    expect(archived.statusCode).toBe(200);
    expect(archived.json<PatchSessionResponse>()).toMatchObject({
      id,
      archived: true,
    });
  });

  it("PATCH /sessions/:id returns 404 for a missing session", async () => {
    const { app } = await fresh();
    const res = await app.inject({
      method: "PATCH",
      url: "/sessions/missing-session",
      payload: { title: "x" },
    });
    await app.close();

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found" });
  });

  it("PATCH /sessions/:id succeeds while the session has a live run", async () => {
    const { app, sessionStore, hub } = await fresh();
    const { id } = await sessionStore.create({ title: "busy" });
    hub.reserve("run-busy-rename", id);
    const res = await app.inject({
      method: "PATCH",
      url: `/sessions/${id}`,
      payload: { title: "renamed-while-busy" },
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json<PatchSessionResponse>().title).toBe("renamed-while-busy");
  });

  it("DELETE /sessions/:id removes JSONL and traces", async () => {
    const { app, sessionStore, tracePort, clearSession } = await fresh();
    const { id } = await sessionStore.create({ title: "drop" });
    const { traceId } = await tracePort.startTrace({
      runId: "run-drop",
      sessionId: id,
    });
    await tracePort.startSpan({
      traceId,
      name: "generation",
      kind: "generation",
    });

    const res = await app.inject({
      method: "DELETE",
      url: `/sessions/${id}`,
    });
    const missing = await app.inject({
      method: "GET",
      url: `/sessions/${id}`,
    });
    const runs = await app.inject({
      method: "GET",
      url: `/sessions/${id}/runs`,
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json<DeleteSessionResponse>()).toEqual({ ok: true });
    expect(missing.statusCode).toBe(404);
    expect(runs.statusCode).toBe(404);
    expect(await sessionStore.get(id)).toBeUndefined();
    expect(await tracePort.listRunsBySession(id, 20)).toEqual([]);
    expect(clearSession).toHaveBeenCalledWith(id);
  });

  it("DELETE /sessions/:id also removes the compact sidecar", async () => {
    const { app, sessionStore } = await fresh();
    const { id } = await sessionStore.create({ title: "drop-compact" });
    const sidecar = join(dir, "pi-sessions", `${id}.compact.json`);
    await writeFile(
      sidecar,
      JSON.stringify({
        summary: "old",
        compactedThroughMessageId: "a1",
        keptFromMessageId: "u2",
        updatedAt: "2026-12-27T00:00:00.000Z",
      }),
      "utf8",
    );
    const res = await app.inject({
      method: "DELETE",
      url: `/sessions/${id}`,
    });
    await app.close();
    expect(res.statusCode).toBe(200);
    await expect(readFile(sidecar, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("DELETE /sessions/:id returns 409 while a live run exists", async () => {
    const { app, sessionStore, hub } = await fresh();
    const { id } = await sessionStore.create({ title: "busy" });
    hub.reserve("run-busy-delete", id);
    const res = await app.inject({
      method: "DELETE",
      url: `/sessions/${id}`,
    });
    await app.close();

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "session_busy" });
    expect(await sessionStore.get(id)).toMatchObject({ id, title: "busy" });
  });

  it("DELETE /sessions/:id returns 404 for a missing session", async () => {
    const { app } = await fresh();
    const res = await app.inject({
      method: "DELETE",
      url: "/sessions/missing-session",
    });
    await app.close();

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found" });
  });

  it("DELETE /sessions/:id rejects an unsafe id", async () => {
    const { app } = await fresh();
    const res = await app.inject({
      method: "DELETE",
      url: "/sessions/..%2F..%2Fconfig",
    });
    await app.close();

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "invalid_session_id" });
  });

  it("GET /sessions/:id/files lists workspace files for composer mentions", async () => {
    const { app, sessionStore } = await fresh();
    await writeFile(join(dir, "notes.md"), "hello", "utf8");
    await mkdir(join(dir, "src"));
    await writeFile(join(dir, "src", "app.ts"), "export {}", "utf8");
    const { id } = await sessionStore.create({ title: "files" });
    const res = await app.inject({
      method: "GET",
      url: `/sessions/${id}/files?q=app`,
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      files: [{ path: "src/app.ts", kind: "file" }],
    });
  });
});
