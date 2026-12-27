import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { piTestPaths } from "../pi/test-runtime.js";

describe("workspace trust routes", () => {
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

  it("requires a trusted workspace before running when trust is required", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-ws-"));
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      ...piTestPaths(dir),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
      requireWorkspaceTrust: true,
    });
    await app.ready();

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "unbound" },
    });
    const session = created.json<{ id: string }>();
    const listed = await app.inject({ method: "GET", url: "/sessions" });
    expect(listed.json<Array<{ workspaceBound?: boolean }>>()[0]?.workspaceBound).toBe(
      false,
    );

    const trusted = await app.inject({
      method: "POST",
      url: "/workspace/trust",
      payload: { path: dir },
    });
    expect(trusted.statusCode).toBe(200);

    const bound = await app.inject({
      method: "POST",
      url: `/sessions/${session.id}/workspace`,
      payload: { path: dir },
    });
    expect(bound.statusCode).toBe(200);
    expect(bound.json()).toMatchObject({ workspaceBound: true });
  });

  it("rebinds a session when the user switches to another trusted directory", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-ws-switch-"));
    const first = join(dir, "one");
    const second = join(dir, "two");
    await mkdir(first);
    await mkdir(second);
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      ...piTestPaths(dir),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
      requireWorkspaceTrust: true,
    });
    await app.ready();
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "switch" },
    });
    const session = created.json<{ id: string }>();
    await app.inject({
      method: "POST",
      url: `/sessions/${session.id}/workspace`,
      payload: { path: first },
    });
    const rebound = await app.inject({
      method: "POST",
      url: `/sessions/${session.id}/workspace`,
      payload: { path: second },
    });
    expect(rebound.statusCode).toBe(200);
    expect(rebound.json()).toMatchObject({
      workspaceBound: true,
      workspaceRoot: second,
    });
  });
});
