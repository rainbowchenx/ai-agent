import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Models } from "@earendil-works/pi-ai";
import type { PermissionPolicy } from "@agent2026/core";
import type { AppConfig } from "@agent2026/shared";
import type { McpSupervisor } from "../mcp/supervisor.js";
import {
  createBuiltinAgentTools,
  type BuiltinToolName,
} from "../pi/builtin-tools.js";
import { toolPortToAgentTools } from "../pi/tool-port-adapter.js";

export const DEFAULT_MAX_TURNS = 8;

export type AssembleRuntimeInput = {
  config: AppConfig;
  workspaceRoot: string;
  models: Models;
  mcp?: McpSupervisor;
  extraTools?: AgentTool[];
  sessionId?: string;
  runId?: string;
};

export type AssembledRuntime = {
  models: Models;
  modelRef: string;
  tools: AgentTool[];
  permissions: PermissionPolicy;
  systemPrompt: string;
  maxTurns: number;
  maxToolCalls?: number;
};

export function assembleRuntime(input: AssembleRuntimeInput): AssembledRuntime {
  const { config, workspaceRoot } = input;
  const agent = config.agents.default;
  const maxTurns = agent.maxTurns ?? DEFAULT_MAX_TURNS;
  const maxToolCalls =
    agent.maxToolCalls === null || agent.maxToolCalls === undefined
      ? undefined
      : agent.maxToolCalls;

  const tools: AgentTool[] = [
    ...createBuiltinAgentTools(
      workspaceRoot,
      agent.tools.builtin as BuiltinToolName[],
    ),
  ];

  const mounted = agent.tools.mcpServers;
  if (input.mcp && mounted.length > 0) {
    let anyReady = false;
    let anyError = false;
    const ctx = {
      sessionId: input.sessionId ?? "",
      runId: input.runId ?? "",
    };
    for (const serverName of mounted) {
      const port = input.mcp.getPort(serverName);
      if (port) {
        tools.push(...toolPortToAgentTools(port, ctx));
        anyReady = true;
        continue;
      }
      const status = input.mcp
        .getStatus()
        .find((entry) => entry.name === serverName);
      if (status?.status === "error" || status?.enabled) {
        anyError = true;
        console.warn(
          `[mcp] mounted server "${serverName}" is not ready (status=${status?.status ?? "missing"}); continuing with available tools`,
        );
      }
    }
    if (!anyReady && anyError) {
      console.warn(
        "[mcp] all mounted MCP servers failed; run continues with builtin tools only",
      );
    }
  }

  if (input.extraTools) {
    tools.push(...input.extraTools);
  }

  return {
    models: input.models,
    modelRef: agent.model,
    tools,
    permissions: config.permissions,
    systemPrompt: agent.systemPrompt,
    maxTurns,
    maxToolCalls,
  };
}
