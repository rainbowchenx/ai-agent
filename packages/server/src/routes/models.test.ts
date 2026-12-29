import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ListModelsResponse } from "@agent2026/shared";
import { createApp } from "../app.js";
import { createFauxAppModels, piTestPaths } from "../pi/test-runtime.js";

describe("GET /models", () => {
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

  it("returns capabilities for the configured faux model", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-models-"));
    const runtime = createFauxAppModels({
      reasoning: false,
      contextWindow: 80,
    });
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      piModels: runtime.models,
      ...piTestPaths(dir),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });
    await app.ready();

    const response = await app.inject({ method: "GET", url: "/models" });
    expect(response.statusCode).toBe(200);
    expect(response.json<ListModelsResponse>()).toEqual({
      models: [
        {
          ref: "openai/gpt-4.1",
          reasoning: false,
          input: ["text", "image"],
          thinkingLevels: ["off"],
          contextWindow: 80,
        },
      ],
    });
  });
});
