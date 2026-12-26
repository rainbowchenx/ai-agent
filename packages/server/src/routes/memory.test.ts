import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import type { DistillStatusView } from "@agent2026/shared";
import type { MemoryBrowser } from "../memory/browse-openviking.js";
import type { MemoryConsolidator } from "../memory/consolidator.js";
import type { MemoryRecaller, RecallCacheEntry } from "../memory/recaller.js";
import { registerMemoryRoutes } from "./memory.js";

function stubMemory(
  partial?: Partial<MemoryConsolidator>,
): MemoryConsolidator {
  return {
    enqueue: vi.fn(),
    getLastResult: () => ({ enabled: false, lastStatus: "idle" }),
    shutdown: async () => undefined,
    ...partial,
  };
}

function mockBrowser(partial: Partial<MemoryBrowser> = {}): MemoryBrowser {
  return {
    listTree: async () => ({
      ok: true,
      view: { uri: "viking://~/memories/", nodes: [] },
    }),
    readItem: async () => ({
      ok: true,
      view: { uri: "viking://~/memories/a.md", content: "x" },
    }),
    search: async () => ({
      ok: true,
      view: { query: "q", hits: [], source: "empty" },
    }),
    forget: async (uri) => ({ ok: true, uri }),
    ...partial,
  };
}

describe("Memory distill status route", () => {
  it("GET /memory/distill/status returns consolidator getLastResult", async () => {
    const status: DistillStatusView = {
      enabled: true,
      lastStatus: "ok",
      lastAt: "2026-09-27T00:00:00.000Z",
      lastRunId: "run-1",
      lastWritten: 2,
      lastMessage: "wrote 2",
    };
    const memory = stubMemory({ getLastResult: () => status });

    const app = Fastify();
    registerMemoryRoutes(app, { memory });
    const res = await app.inject({
      method: "GET",
      url: "/memory/distill/status",
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(status);
  });
});

describe("POST /sessions/:id/memory/refresh", () => {
  it("returns 409 when gate closed (no cache written)", async () => {
    const memory = stubMemory();
    const entry: RecallCacheEntry = {
      block: "",
      query: "q",
      fetchedAt: new Date().toISOString(),
      hitCount: 0,
      source: "error",
    };
    const memoryRecaller: MemoryRecaller = {
      resolveForRun: async () => "",
      getCache: () => undefined,
      clearSession: () => undefined,
      refresh: async () => entry,
    };
    const sessionStore = {
      get: async (id: string) =>
        id === "s1"
          ? {
              id: "s1",
              createdAt: new Date(),
              updatedAt: new Date(),
            }
          : null,
      getMessages: async () => [{ role: "user" as const, content: "hi" }],
    };

    const app = Fastify();
    registerMemoryRoutes(app, {
      memory,
      memoryRecaller,
      sessionStore: sessionStore as never,
    });
    const res = await app.inject({
      method: "POST",
      url: "/sessions/s1/memory/refresh",
      payload: { query: "pnpm" },
    });
    await app.close();
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ ok: false, reason: "gate_closed" });
  });

  it("returns ok when refresh caches entry", async () => {
    const cached: RecallCacheEntry = {
      block: "## 相关长期记忆",
      query: "pnpm",
      fetchedAt: new Date().toISOString(),
      hitCount: 1,
      source: "find",
    };
    const memory = stubMemory({
      getLastResult: () => ({ enabled: true, lastStatus: "idle" }),
    });
    const memoryRecaller: MemoryRecaller = {
      resolveForRun: async () => cached.block,
      getCache: () => cached,
      clearSession: () => undefined,
      refresh: async () => cached,
    };
    const sessionStore = {
      get: async () => ({
        id: "s1",
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      getMessages: async () => [],
    };

    const app = Fastify();
    registerMemoryRoutes(app, {
      memory,
      memoryRecaller,
      sessionStore: sessionStore as never,
    });
    const res = await app.inject({
      method: "POST",
      url: "/sessions/s1/memory/refresh",
      payload: { query: "pnpm" },
    });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ok: true,
      hitCount: 1,
      source: "find",
      cached: true,
    });
  });

  it("returns 503 session_migration_failed even when recaller is missing", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, {
      memory: stubMemory(),
      migrationFailed: true,
    });
    const res = await app.inject({
      method: "POST",
      url: "/sessions/s1/memory/refresh",
      payload: { query: "blocked" },
    });
    await app.close();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: "session_migration_failed" });
  });
});

describe("Memory browser routes", () => {
  it("GET /memory/tree returns nodes", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, {
      memory: stubMemory(),
      memoryBrowser: mockBrowser({
        listTree: async () => ({
          ok: true,
          view: {
            uri: "viking://~/memories/",
            nodes: [
              {
                uri: "viking://~/memories/agent2026",
                name: "agent2026",
                kind: "dir",
              },
            ],
          },
        }),
      }),
    });
    const res = await app.inject({ method: "GET", url: "/memory/tree" });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(res.json().nodes[0].name).toBe("agent2026");
  });

  it("GET /memory/tree maps 503", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, {
      memory: stubMemory(),
      memoryBrowser: mockBrowser({
        listTree: async () => ({
          ok: false,
          status: 503,
          reason: "openviking_unavailable",
        }),
      }),
    });
    const res = await app.inject({ method: "GET", url: "/memory/tree" });
    await app.close();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      ok: false,
      reason: "openviking_unavailable",
    });
  });

  it("GET /memory/tree returns 503 when browser missing", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, { memory: stubMemory() });
    const res = await app.inject({ method: "GET", url: "/memory/tree" });
    await app.close();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ ok: false, reason: "browser_unavailable" });
  });

  it("GET /memory/item returns content", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, {
      memory: stubMemory(),
      memoryBrowser: mockBrowser({
        readItem: async () => ({
          ok: true,
          view: {
            uri: "viking://~/memories/a.md",
            content: "hello",
            contentType: "markdown",
          },
        }),
      }),
    });
    const res = await app.inject({
      method: "GET",
      url: "/memory/item?uri=viking://~/memories/a.md",
    });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      uri: "viking://~/memories/a.md",
      content: "hello",
      contentType: "markdown",
    });
  });

  it("GET /memory/item requires uri", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, {
      memory: stubMemory(),
      memoryBrowser: mockBrowser(),
    });
    const res = await app.inject({ method: "GET", url: "/memory/item" });
    await app.close();
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ ok: false, reason: "missing_uri" });
  });

  it("POST /memory/search returns hits", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, {
      memory: stubMemory(),
      memoryBrowser: mockBrowser({
        search: async () => ({
          ok: true,
          view: {
            query: "pnpm",
            hits: [
              {
                uri: "viking://~/memories/a.md",
                title: "a",
                snippet: "use pnpm",
              },
            ],
            source: "find",
          },
        }),
      }),
    });
    const res = await app.inject({
      method: "POST",
      url: "/memory/search",
      payload: { query: "pnpm", limit: 10 },
    });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      query: "pnpm",
      hits: [
        {
          uri: "viking://~/memories/a.md",
          title: "a",
          snippet: "use pnpm",
        },
      ],
      source: "find",
    });
  });

  it("DELETE /memory/item requires uri", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, {
      memory: stubMemory(),
      memoryBrowser: mockBrowser(),
    });
    const res = await app.inject({
      method: "DELETE",
      url: "/memory/item",
      payload: {},
    });
    await app.close();
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ ok: false, reason: "missing_uri" });
  });

  it("DELETE /memory/item returns ok", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, {
      memory: stubMemory(),
      memoryBrowser: mockBrowser({
        forget: async (uri) => ({ ok: true, uri }),
      }),
    });
    const res = await app.inject({
      method: "DELETE",
      url: "/memory/item",
      payload: { uri: "viking://~/memories/a.md" },
    });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ok: true,
      uri: "viking://~/memories/a.md",
    });
  });

  it("DELETE /memory/item maps 501", async () => {
    const app = Fastify();
    registerMemoryRoutes(app, {
      memory: stubMemory(),
      memoryBrowser: mockBrowser({
        forget: async () => ({
          ok: false,
          status: 501,
          reason: "forget_unavailable",
        }),
      }),
    });
    const res = await app.inject({
      method: "DELETE",
      url: "/memory/item",
      payload: { uri: "viking://~/memories/a.md" },
    });
    await app.close();
    expect(res.statusCode).toBe(501);
    expect(res.json()).toEqual({
      ok: false,
      reason: "forget_unavailable",
    });
  });
});
