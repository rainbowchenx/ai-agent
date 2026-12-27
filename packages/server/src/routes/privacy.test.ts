import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { piTestPaths } from "../pi/test-runtime.js";

describe("privacy routes", () => {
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

  it("lists destinations and evaluates the file credential store", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-privacy-"));
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      ...piTestPaths(dir),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/privacy" });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      destinations: string[];
      credentialStore: { kind: string; recommendation: string };
    }>();
    expect(body.destinations.join("\n")).toContain("模型");
    expect(body.credentialStore.kind).toBe("file");
    expect(body.credentialStore.recommendation).toContain("系统凭据库");
  });
});
