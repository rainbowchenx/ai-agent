import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { AppConfig } from "@agent2026/shared";
import { createApp } from "../app.js";
import { createFauxAppModels, piTestPaths } from "../pi/test-runtime.js";

describe("first-use setup routes", () => {
  let dir = "";
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  const envSnapshot = process.env.OPENAI_API_KEY;

  afterEach(async () => {
    if (envSnapshot === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = envSnapshot;
    }
    if (app) {
      await app.close();
      app = undefined;
    }
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  async function freshApp(options?: { withModel?: boolean }) {
    dir = await mkdtemp(join(tmpdir(), "agent2026-setup-"));
    const runtime = createFauxAppModels();
    if (options?.withModel !== false) {
      runtime.faux.setResponses([fauxAssistantMessage("pong")]);
    }
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      piModels: runtime.models,
      ...piTestPaths(dir),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
      requireWorkspaceTrust: true,
    });
    await app.ready();
    return app;
  }

  it("reports missing model and workspace before first use", async () => {
    delete process.env.OPENAI_API_KEY;
    const app = await freshApp();
    const status = await app.inject({ method: "GET", url: "/setup/status" });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({
      modelReady: false,
      workspaceReady: false,
    });
    expect(status.json().destinations.join("\n")).toContain("模型");
  });

  it("marks the model ready after a credential is saved", async () => {
    delete process.env.OPENAI_API_KEY;
    const app = await freshApp();
    const before = await app.inject({ method: "GET", url: "/setup/status" });
    expect(before.json()).toMatchObject({ modelReady: false });
    const saved = await app.inject({
      method: "PUT",
      url: "/credentials/openai",
      payload: { value: "sk-secret-should-not-leak" },
    });
    expect(saved.statusCode).toBe(200);
    const after = await app.inject({ method: "GET", url: "/setup/status" });
    expect(after.json()).toMatchObject({ modelReady: true });
    expect(JSON.stringify(after.json())).not.toContain("sk-secret-should-not-leak");
  });

  it("probes the current model without returning secrets", async () => {
    process.env.OPENAI_API_KEY = "sk-secret-should-not-leak";
    const app = await freshApp();
    const probe = await app.inject({ method: "POST", url: "/setup/probe" });
    expect(probe.statusCode).toBe(200);
    expect(probe.json()).toMatchObject({ ok: true });
    expect(JSON.stringify(probe.json())).not.toContain("sk-secret-should-not-leak");
  });

  it("sanitizes probe failures without leaking secrets", async () => {
    process.env.OPENAI_API_KEY = "sk-secret-should-not-leak";
    dir = await mkdtemp(join(tmpdir(), "agent2026-setup-"));
    const runtime = createFauxAppModels();
    const models = new Proxy(runtime.models, {
      get(target, prop, receiver) {
        if (prop === "completeSimple") {
          return async () => {
            throw new Error("unauthorized sk-secret-should-not-leak");
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      piModels: models,
      ...piTestPaths(dir),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
      requireWorkspaceTrust: true,
    });
    await app.ready();
    const probe = await app.inject({ method: "POST", url: "/setup/probe" });
    expect(probe.statusCode).toBe(400);
    expect(probe.json()).toMatchObject({ ok: false });
    expect(JSON.stringify(probe.json())).not.toContain("sk-secret-should-not-leak");
  });

  it("creates and trusts a sample workspace with compare files", async () => {
    const app = await freshApp();
    const created = await app.inject({
      method: "POST",
      url: "/setup/sample-workspace",
    });
    expect(created.statusCode).toBe(200);
    const body = created.json<{ path: string; files: string[] }>();
    expect(body.files).toEqual(["old.md", "new.md"]);
    expect(await readFile(join(body.path, "old.md"), "utf8")).toContain("默认");
    const workspace = await app.inject({ method: "GET", url: "/workspace" });
    expect(
      workspace.json<{ trusted: Array<{ path: string }> }>().trusted[0]?.path,
    ).toBe(body.path);
    const config = await app.inject({ method: "GET", url: "/config" });
    expect(config.json<AppConfig>().agents.default.tools.builtin).toEqual(
      expect.arrayContaining(["read_file", "list_dir", "search_text"]),
    );
    const status = await app.inject({ method: "GET", url: "/setup/status" });
    expect(status.json()).toMatchObject({
      workspaceReady: true,
      compareToolsReady: true,
    });
  });
});
