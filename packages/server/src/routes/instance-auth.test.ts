import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { piTestPaths } from "../pi/test-runtime.js";

describe("instance auth", () => {
  let dir = "";
  let app: Awaited<ReturnType<typeof createApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  async function freshApp() {
    dir = await mkdtemp(join(tmpdir(), "agent2026-auth-"));
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      ...piTestPaths(dir),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
      instanceToken: "test-token",
      instanceId: "instance-1",
    });
    await app.ready();
    return app;
  }

  it("exposes instanceId on health without a token", async () => {
    const app = await freshApp();
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, instanceId: "instance-1" });
  });

  it("rejects session reads and config writes without a token", async () => {
    const app = await freshApp();
    const sessions = await app.inject({ method: "GET", url: "/sessions" });
    expect(sessions.statusCode).toBe(401);
    const config = await app.inject({ method: "GET", url: "/config" });
    expect(config.statusCode).toBe(401);
  });

  it("accepts a matching bearer token", async () => {
    const app = await freshApp();
    const res = await app.inject({
      method: "GET",
      url: "/sessions",
      headers: { authorization: "Bearer test-token" },
    });
    expect(res.statusCode).toBe(200);
  });

  it("rejects a foreign CORS origin", async () => {
    const app = await freshApp();
    const res = await app.inject({
      method: "OPTIONS",
      url: "/sessions",
      headers: {
        origin: "https://evil.example",
        "access-control-request-method": "GET",
      },
    });
    expect(res.headers["access-control-allow-origin"]).not.toBe(
      "https://evil.example",
    );
  });

  it("allows opaque origin null when an instance token is required", async () => {
    const app = await freshApp();
    const res = await app.inject({
      method: "OPTIONS",
      url: "/sessions",
      headers: {
        origin: "null",
        "access-control-request-method": "GET",
      },
    });
    expect(res.headers["access-control-allow-origin"]).toBe("null");
  });
});
