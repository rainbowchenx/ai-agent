import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ToolPort } from "@agent2026/core";
import { defaultAppConfig } from "@agent2026/shared";
import { assembleRuntime } from "./runtime.js";
import type { GeneralMcpSupervisor } from "../pi/general-mcp-supervisor.js";
import { createFauxAppModels } from "../pi/test-runtime.js";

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

function fakeAgentTool(name: string): AgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: { type: "object", properties: {} },
    execute: async () => ({
      content: [{ type: "text", text: name }],
      details: undefined,
    }),
  };
}

describe("assembleRuntime", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("assembles Pi models, builtin tools, permissions, and system prompt", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runtime-"));
    const { models } = createFauxAppModels();
    const runtime = assembleRuntime({
      config: defaultAppConfig(),
      workspaceRoot: dir,
      models,
    });

    expect(runtime.modelRef).toBe("openai/gpt-4.1");
    expect(runtime.models).toBe(models);
    expect(runtime.systemPrompt).toContain("You are a helpful assistant.");
    expect(runtime.systemPrompt).toContain("diff-report");
    expect(runtime.tools.map((tool) => tool.name)).toEqual([
      "http_fetch",
      "read_file",
      "list_dir",
      "search_text",
    ]);
    expect(runtime.permissions).toEqual({ mode: "default", allowlist: [] });
  });

  it("merges mounted ready general MCP tools into AgentTools", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runtime-"));
    const config = defaultAppConfig();
    config.mcpServers = {
      svc: {
        transport: "stdio",
        command: "npx",
        args: [],
        enabled: true,
      },
    };
    config.agents.default.tools.mcpServers = ["svc"];

    const { models } = createFauxAppModels();
    const runtime = assembleRuntime({
      config,
      workspaceRoot: dir,
      models,
      generalMcp: fakeGeneralMcp({
        listAgentTools: (mounted) =>
          mounted.includes("svc") ? [fakeAgentTool("svc__x")] : [],
        getStatus: () => [
          {
            name: "svc",
            enabled: true,
            transport: "stdio",
            status: "ready",
            toolCount: 1,
            tools: [{ name: "svc__x" }],
          },
        ],
      }),
    });

    expect(runtime.tools.map((tool) => tool.name)).toEqual([
      "http_fetch",
      "read_file",
      "list_dir",
      "search_text",
      "svc__x",
    ]);
  });

  it("does not mount user MCP tools from the old ToolPort supervisor", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runtime-"));
    const config = defaultAppConfig();
    config.mcpServers = {
      svc: {
        transport: "stdio",
        command: "npx",
        args: [],
        enabled: true,
      },
    };
    config.agents.default.tools.mcpServers = ["svc"];

    const mcpPort: ToolPort = {
      list: () => [
        {
          name: "svc__x",
          description: "x",
          parameters: { type: "object", properties: {} },
        },
      ],
      execute: async () => "x",
    };

    const { models } = createFauxAppModels();
    const runtime = assembleRuntime({
      config,
      workspaceRoot: dir,
      models,
      mcp: {
        reconcile: async () => undefined,
        getPort: (name) => (name === "svc" ? mcpPort : undefined),
        getStatus: () => [
          {
            name: "svc",
            enabled: true,
            transport: "stdio",
            status: "ready",
            toolCount: 1,
            tools: [{ name: "svc__x" }],
          },
        ],
        refreshTools: async () => undefined,
        shutdown: async () => undefined,
      },
    });

    expect(runtime.tools.map((tool) => tool.name)).toEqual([
      "http_fetch",
      "read_file",
      "list_dir",
      "search_text",
    ]);
  });

  it("excludes disabled or unmounted MCP tools", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runtime-"));
    const config = defaultAppConfig();
    config.mcpServers = {
      svc: {
        transport: "stdio",
        command: "npx",
        args: [],
        enabled: true,
      },
    };
    config.agents.default.tools.mcpServers = [];

    const { models } = createFauxAppModels();
    const runtime = assembleRuntime({
      config,
      workspaceRoot: dir,
      models,
      generalMcp: fakeGeneralMcp({
        listAgentTools: (mounted) =>
          mounted.includes("svc") ? [fakeAgentTool("svc__x")] : [],
        getStatus: () => [
          {
            name: "svc",
            enabled: true,
            transport: "stdio",
            status: "ready",
            toolCount: 1,
            tools: [{ name: "svc__x" }],
          },
        ],
      }),
    });

    expect(runtime.tools.map((tool) => tool.name)).toEqual([
      "http_fetch",
      "read_file",
      "list_dir",
      "search_text",
    ]);
  });

  it("continues with builtins when mounted MCP ports are all errors", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runtime-"));
    const config = defaultAppConfig();
    config.mcpServers = {
      broken: {
        transport: "http",
        url: "http://127.0.0.1:9/mcp",
        enabled: true,
      },
    };
    config.agents.default.tools.mcpServers = ["broken"];

    const { models } = createFauxAppModels();
    const runtime = assembleRuntime({
      config,
      workspaceRoot: dir,
      models,
      generalMcp: fakeGeneralMcp({
        listAgentTools: () => [],
        getStatus: () => [
          {
            name: "broken",
            enabled: true,
            transport: "http",
            status: "error",
            toolCount: 0,
            tools: [],
            lastError: "unreachable",
          },
        ],
      }),
    });

    expect(runtime.tools.map((tool) => tool.name)).toEqual([
      "http_fetch",
      "read_file",
      "list_dir",
      "search_text",
    ]);
  });

  it("excludes openviking conversation tools even when mounted", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runtime-"));
    const config = defaultAppConfig();
    config.agents.default.tools.mcpServers = ["openviking", "svc"];

    const { models } = createFauxAppModels();
    const runtime = assembleRuntime({
      config,
      workspaceRoot: dir,
      models,
      generalMcp: fakeGeneralMcp({
        listAgentTools: (mounted) =>
          mounted.flatMap((name) =>
            name === "svc"
              ? [fakeAgentTool("svc__x")]
              : name === "openviking"
                ? [fakeAgentTool("openviking__find")]
                : [],
          ),
        getStatus: () => [
          {
            name: "svc",
            enabled: true,
            transport: "stdio",
            status: "ready",
            toolCount: 1,
            tools: [{ name: "svc__x" }],
          },
          {
            name: "openviking",
            enabled: true,
            transport: "http",
            status: "ready",
            toolCount: 1,
            tools: [{ name: "openviking__find" }],
          },
        ],
      }),
    });

    expect(runtime.tools.map((tool) => tool.name)).toEqual([
      "http_fetch",
      "read_file",
      "list_dir",
      "search_text",
      "svc__x",
    ]);
  });

  it("adds extension tools that do not collide with existing names", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runtime-ext-"));
    const { models } = createFauxAppModels();
    const runtime = assembleRuntime({
      config: defaultAppConfig(),
      workspaceRoot: dir,
      models,
      extraTools: [fakeAgentTool("hello"), fakeAgentTool("read_file")],
    });
    expect(runtime.tools.map((tool) => tool.name)).toContain("hello");
    expect(runtime.tools.filter((tool) => tool.name === "read_file")).toHaveLength(1);
  });

  it("keeps local compare tools when no MCP is mounted", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runtime-"));
    const { models } = createFauxAppModels();
    const runtime = assembleRuntime({
      config: defaultAppConfig(),
      workspaceRoot: dir,
      models,
    });
    expect(runtime.tools.map((tool) => tool.name)).toEqual([
      "http_fetch",
      "read_file",
      "list_dir",
      "search_text",
    ]);
  });
});
