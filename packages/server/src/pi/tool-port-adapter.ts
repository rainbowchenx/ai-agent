import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ToolPort } from "@agent2026/core";

/** Adapt a legacy ToolPort (MCP supervisor injection) into Pi AgentTools. */
export function toolPortToAgentTools(
  port: ToolPort,
  ctx: { sessionId: string; runId: string },
): AgentTool[] {
  return port.list().map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    execute: async (_toolCallId, params, signal) => {
      const text = await port.execute(
        tool.name,
        (params ?? {}) as Record<string, unknown>,
        {
          sessionId: ctx.sessionId,
          runId: ctx.runId,
          signal,
        },
      );
      return {
        content: [{ type: "text", text }],
        details: undefined,
      };
    },
  }));
}
