import { describe, expect, it, vi } from "vitest";
import type { Tool } from "@earendil-works/pi-mcp";
import {
  mcpToolsToAgentTools,
  namespacedToolName,
} from "./mcp-tools.js";

describe("namespacedToolName", () => {
  it("maps filesystem + read_file to filesystem__read_file", () => {
    expect(namespacedToolName("filesystem", "read_file")).toBe(
      "filesystem__read_file",
    );
  });
});

describe("mcpToolsToAgentTools", () => {
  it("namespaces tools and calls MCP with the original tool name", async () => {
    const listed: Tool[] = [
      {
        name: "echo",
        description: "Echo input",
        inputSchema: {
          type: "object",
          properties: { message: { type: "string" } },
        },
      },
    ];
    const callTool = vi.fn(async () => ({
      content: [{ type: "text" as const, text: "pong" }],
    }));
    const listTools = vi.fn(async () => listed);
    const client = { listTools, callTool };

    const [agentTool] = await mcpToolsToAgentTools("demo", client);

    expect(listTools).toHaveBeenCalledOnce();
    expect(agentTool?.name).toBe("demo__echo");
    expect(agentTool?.description).toBe("Echo input");
    expect(agentTool?.label).toBe("echo");
    await agentTool?.execute("id-1", { message: "ping" });
    expect(callTool).toHaveBeenCalledWith(
      "echo",
      { message: "ping" },
      expect.objectContaining({ signal: undefined }),
    );
  });
});