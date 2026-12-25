import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { piTestPaths } from "./pi/test-runtime.js";
import { SESSION_MIGRATION_FAILED_ERROR } from "./routes/session-migration-guard.js";

describe("session migration failure", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  async function appWithBrokenMigrationMarker() {
    dir = await mkdtemp(join(tmpdir(), "agent2026-mig-fail-"));
    const paths = piTestPaths(dir);
    await mkdir(paths.piSessionsDir, { recursive: true });
    // Directory at marker path makes readMigrationState throw (not ENOENT).
    await mkdir(join(paths.piSessionsDir, ".migrated-from-sqlite.json"), {
      recursive: true,
    });
    const app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      ...paths,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });
    await app.ready();
    return app;
  }

  it("GET /sessions returns 503 when migration failed", async () => {
    const app = await appWithBrokenMigrationMarker();
    const res = await app.inject({ method: "GET", url: "/sessions" });
    await app.close();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: SESSION_MIGRATION_FAILED_ERROR });
  });

  it("POST /sessions returns 503 when migration failed", async () => {
    const app = await appWithBrokenMigrationMarker();
    const res = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "blocked" },
    });
    await app.close();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: SESSION_MIGRATION_FAILED_ERROR });
  });

  it("GET /sessions/:id/runs returns 503 when migration failed", async () => {
    const app = await appWithBrokenMigrationMarker();
    const res = await app.inject({
      method: "GET",
      url: "/sessions/any-session/runs",
    });
    await app.close();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: SESSION_MIGRATION_FAILED_ERROR });
  });

  it("POST /sessions/:id/memory/refresh returns 503 when migration failed", async () => {
    const app = await appWithBrokenMigrationMarker();
    const res = await app.inject({
      method: "POST",
      url: "/sessions/any-session/memory/refresh",
      payload: { query: "blocked" },
    });
    await app.close();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: SESSION_MIGRATION_FAILED_ERROR });
  });
});