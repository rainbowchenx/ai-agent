import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import type { ToolPort } from "@agent2026/core";
import type { McpSupervisor } from "../mcp/supervisor.js";
import type { GeneralMcpSupervisor } from "../pi/general-mcp-supervisor.js";
import { createApp } from "../app.js";
import { piTestPaths } from "../pi/test-runtime.js";
import { registerMcpRoutes } from "./mcp.js";
import { maskConfigSecrets } from "./config-mask.js";
import { defaultAppConfig } from "@agent2026/shared";

function emptyOldMcp(
  overrides: Partial<McpSupervisor> = {},
): McpSupervisor {
  return {
    reconcile: async () => undefined,
    getPort: () => undefined,
    getStatus: () => [],
    refreshTools: async () => undefined,
    shutdown: async () => undefined,
    ...overrides,
  };
}

function fakeGeneralMcp(
  overrides: Partial<GeneralMcpSupervisor> = {},
): GeneralMcpSupervisor {
  return {
    reconcile: async () => undefined,
    getStatus: () => [],
    refreshTools: async () => undefined,
    shutdown: async () => undefined,
    listAgentTools: () => [],
    ...overrides,
  };
}

describe("MCP routes", () => {
  it("GET /mcp/status returns general supervisor status shape", async () => {
    const generalMcp = fakeGeneralMcp({
      getStatus: () => [
        {
          name: "demo",
          enabled: true,
          transport: "stdio",
          status: "ready",
          toolCount: 1,
          tools: [{ name: "demo__echo", description: "echo" }],
        },
      ],
    });

    const app = Fastify();
    registerMcpRoutes(app, { generalMcp, mcp: emptyOldMcp() });
    const res = await app.inject({ method: "GET", url: "/mcp/status" });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      {
        name: "demo",
        enabled: true,
        transport: "stdio",
        status: "ready",
        toolCount: 1,
        tools: [{ name: "demo__echo", description: "echo" }],
      },
    ]);
  });

  it("GET /mcp/status merges OpenViking from the existing supervisor", async () => {
    const generalMcp = fakeGeneralMcp({
      getStatus: () => [
        {
          name: "demo",
          enabled: true,
          transport: "stdio",
          status: "ready",
          toolCount: 1,
          tools: [{ name: "demo__echo", description: "echo" }],
        },
      ],
    });
    const mcp = emptyOldMcp({
      getStatus: () => [
        {
          name: "openviking",
          enabled: true,
          transport: "http",
          status: "ready",
          toolCount: 2,
          tools: [{ name: "search", description: "search memories" }],
        },
      ],
    });

    const app = Fastify();
    registerMcpRoutes(app, { generalMcp, mcp });
    const res = await app.inject({ method: "GET", url: "/mcp/status" });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      {
        name: "demo",
        enabled: true,
        transport: "stdio",
        status: "ready",
        toolCount: 1,
        tools: [{ name: "demo__echo", description: "echo" }],
      },
      {
        name: "openviking",
        enabled: true,
        transport: "http",
        status: "ready",
        toolCount: 2,
        tools: [{ name: "search", description: "search memories" }],
      },
    ]);
  });

  it("POST /mcp/:serverName/refresh triggers general refreshTools", async () => {
    const refreshTools = vi.fn(async () => undefined);
    const generalMcp = fakeGeneralMcp({
      getStatus: () => [
        {
          name: "demo",
          enabled: true,
          transport: "http",
          status: "ready",
          toolCount: 0,
          tools: [],
        },
      ],
      refreshTools,
    });

    const app = Fastify();
    registerMcpRoutes(app, { generalMcp, mcp: emptyOldMcp() });
    const res = await app.inject({
      method: "POST",
      url: "/mcp/demo/refresh",
    });
    await app.close();

    expect(refreshTools).toHaveBeenCalledWith("demo");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, status: { name: "demo" } });
  });

  it("POST /mcp/openviking/refresh uses the existing supervisor", async () => {
    const generalRefresh = vi.fn(async () => undefined);
    const ovRefresh = vi.fn(async () => undefined);
    const generalMcp = fakeGeneralMcp({ refreshTools: generalRefresh });
    const mcp = emptyOldMcp({
      getStatus: () => [
        {
          name: "openviking",
          enabled: true,
          transport: "http",
          status: "ready",
          toolCount: 0,
          tools: [],
        },
      ],
      refreshTools: ovRefresh,
    });

    const app = Fastify();
    registerMcpRoutes(app, { generalMcp, mcp });
    const res = await app.inject({
      method: "POST",
      url: "/mcp/openviking/refresh",
    });
    await app.close();

    expect(ovRefresh).toHaveBeenCalledWith("openviking");
    expect(generalRefresh).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      ok: true,
      status: { name: "openviking" },
    });
  });
});

describe("OpenViking MCP isolation", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("keeps the OpenViking port on mcp.getPort(\"openviking\")", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-ov-port-"));
    const ovPort: ToolPort = {
      list: () => [
        {
          name: "search",
          description: "search memories",
          parameters: { type: "object", properties: {} },
        },
      ],
      execute: async () => "ok",
    };
    const mcp = emptyOldMcp({
      getPort: (name) => (name === "openviking" ? ovPort : undefined),
      getStatus: () => [
        {
          name: "openviking",
          enabled: true,
          transport: "http",
          status: "ready",
          toolCount: 1,
          tools: [{ name: "search", description: "search memories" }],
        },
      ],
    });

    const app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      ...piTestPaths(dir),
      mcp,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });

    expect(app.mcpSupervisor.getPort("openviking")).toBe(ovPort);

    const status = await app.inject({ method: "GET", url: "/mcp/status" });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual([
      {
        name: "openviking",
        enabled: true,
        transport: "http",
        status: "ready",
        toolCount: 1,
        tools: [{ name: "search", description: "search memories" }],
      },
    ]);

    await app.close();
  });
});

describe("maskConfigSecrets", () => {
  it("masks Authorization and token-like headers on GET config", () => {
    const config = defaultAppConfig();
    config.mcpServers = {
      ov: {
        transport: "http",
        url: "http://localhost:1933/mcp",
        enabled: true,
        headers: {
          Authorization: "Bearer super-secret-token",
          "X-Api-Key": "abcdefghij",
          "X-Trace-Id": "plain-ok",
        },
      },
    };

    const masked = maskConfigSecrets(config);
    const headers = masked.mcpServers?.ov;
    expect(headers && headers.transport === "http" && headers.headers).toEqual({
      Authorization: "Be****en",
      "X-Api-Key": "ab****ij",
      "X-Trace-Id": "plain-ok",
    });
    // original untouched
    expect(
      config.mcpServers?.ov &&
        config.mcpServers.ov.transport === "http" &&
        config.mcpServers.ov.headers?.Authorization,
    ).toBe("Bearer super-secret-token");
  });
});
