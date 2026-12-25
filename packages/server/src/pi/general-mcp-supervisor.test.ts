import { describe, expect, it, vi } from "vitest";
import type { Tool } from "@earendil-works/pi-mcp";
import type { AppConfig } from "@agent2026/shared";
import { defaultAppConfig } from "@agent2026/shared";
import { OPENVIKING_SERVER_NAME } from "../openviking/constants.js";
import {
  createGeneralMcpSupervisor,
  type GeneralMcpClientFactory,
} from "./general-mcp-supervisor.js";

function fakeClient(tools: Tool[]) {
  return {
    listTools: vi.fn(async () => tools),
    callTool: vi.fn(),
    close: vi.fn(async () => undefined),
  };
}

function baseConfig(): AppConfig {
  return defaultAppConfig();
}

describe("GeneralMcpSupervisor", () => {
  it("skips the openviking server and lists namespaced tools for mounted servers", async () => {
    const listed: Tool[] = [
      {
        name: "read_file",
        description: "Read a file",
        inputSchema: { type: "object", properties: {} },
      },
    ];
    const filesystemClient = fakeClient(listed);
    const connect = vi.fn(async (name: string) => {
      if (name === "filesystem") {
        return filesystemClient as never;
      }
      throw new Error(`unexpected server ${name}`);
    });
    const factory: GeneralMcpClientFactory = { connect };

    const supervisor = createGeneralMcpSupervisor(factory);
    const config = baseConfig();
    config.mcpServers = {
      [OPENVIKING_SERVER_NAME]: {
        transport: "http",
        url: "http://127.0.0.1:1933/mcp",
        enabled: true,
      },
      filesystem: {
        transport: "stdio",
        command: "npx",
        args: [],
        enabled: true,
      },
    };

    await supervisor.reconcile(config);

    expect(connect).toHaveBeenCalledOnce();
    expect(connect).toHaveBeenCalledWith("filesystem", config.mcpServers.filesystem);
    expect(supervisor.getStatus().map((row) => row.name)).toEqual(["filesystem"]);
    expect(supervisor.getStatus()[0]?.tools[0]?.name).toBe(
      "filesystem__read_file",
    );

    const agentTools = supervisor.listAgentTools(["filesystem"]);
    expect(agentTools).toHaveLength(1);
    expect(agentTools[0]?.name).toBe("filesystem__read_file");
  });

  it("records error state without failing reconcile for other servers", async () => {
    const connect = vi.fn(async (name: string) => {
      if (name === "bad") {
        throw new Error("connect failed");
      }
      return fakeClient([
        { name: "ok_tool", inputSchema: { type: "object", properties: {} } },
      ]) as never;
    });
    const supervisor = createGeneralMcpSupervisor({ connect });
    const config = baseConfig();
    config.mcpServers = {
      bad: {
        transport: "stdio",
        command: "npx",
        args: [],
        enabled: true,
      },
      good: {
        transport: "stdio",
        command: "npx",
        args: [],
        enabled: true,
      },
    };

    await supervisor.reconcile(config);

    const byName = new Map(supervisor.getStatus().map((row) => [row.name, row]));
    expect(byName.get("bad")?.status).toBe("error");
    expect(byName.get("good")?.status).toBe("ready");
    expect(supervisor.listAgentTools(["good"])[0]?.name).toBe("good__ok_tool");
  });

  it("keeps error session on second reconcile without reconnecting", async () => {
    const connect = vi.fn(async (name: string) => {
      if (name === "bad") {
        throw new Error("connect failed");
      }
      throw new Error(`unexpected server ${name}`);
    });
    const supervisor = createGeneralMcpSupervisor({ connect });
    const config = baseConfig();
    config.mcpServers = {
      bad: {
        transport: "stdio",
        command: "npx",
        args: [],
        enabled: true,
      },
    };

    await supervisor.reconcile(config);
    expect(connect).toHaveBeenCalledOnce();
    expect(supervisor.getStatus()[0]?.status).toBe("error");

    await supervisor.reconcile(config);
    expect(connect).toHaveBeenCalledOnce();
    expect(supervisor.getStatus()[0]?.status).toBe("error");
  });
});