import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  normalizeMcpInputSchema,
  toLlmContent,
  type McpRequestOptions,
  type Tool,
} from "@earendil-works/pi-mcp";

export function namespacedToolName(server: string, tool: string): string {
  return `${server}__${tool}`;
}

export type McpToolsClient = {
  listTools(): Promise<Tool[]>;
  callTool(
    name: string,
    args?: Record<string, unknown>,
    options?: McpRequestOptions,
  ): Promise<import("@earendil-works/pi-mcp").CallToolResult>;
};

function toolParameters(inputSchema: unknown): object {
  if (
    inputSchema &&
    typeof inputSchema === "object" &&
    !Array.isArray(inputSchema)
  ) {
    const schema = inputSchema as Record<string, unknown>;
    if (schema.type === "object" || schema.type === undefined) {
      return normalizeMcpInputSchema(schema);
    }
  }
  return { type: "object", properties: {} };
}

export async function mcpToolsToAgentTools(
  server: string,
  client: McpToolsClient,
  cachedTools?: Tool[],
): Promise<AgentTool[]> {
  const tools = cachedTools ?? (await client.listTools());

  return tools.map((tool) => ({
    name: namespacedToolName(server, tool.name),
    label: tool.title ?? tool.name,
    description: tool.description ?? tool.name,
    parameters: toolParameters(tool.inputSchema),
    execute: async (_toolCallId, params, signal) => {
      const result = await client.callTool(
        tool.name,
        params as Record<string, unknown>,
        { signal },
      );
      return {
        content: toLlmContent(result),
        details: undefined,
        isError: result.isError === true,
      };
    },
  }));
}