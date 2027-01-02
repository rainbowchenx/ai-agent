import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Models } from "@earendil-works/pi-ai";
import type { PermissionPolicy } from "@agent2026/core";
import type { AppConfig, InstalledSkill, ThinkingLevel } from "@agent2026/shared";
import { formatSkillsForPrompt } from "../packages/skill-prompt.js";
import {
  createBuiltinAgentTools,
  type BuiltinToolName,
} from "../pi/builtin-tools.js";
import type { GeneralMcpSupervisor } from "../pi/general-mcp-supervisor.js";
import { OPENVIKING_SERVER_NAME } from "../openviking/constants.js";

export const DEFAULT_MAX_TURNS = 8;

export type AssembleRuntimeInput = {
  config: AppConfig;
  workspaceRoot: string;
  models: Models;
  generalMcp?: GeneralMcpSupervisor;
  extraTools?: AgentTool[];
  enabledSkills?: InstalledSkill[];
  readSkillTool?: AgentTool;
};

export type AssembledRuntime = {
  models: Models;
  modelRef: string;
  tools: AgentTool[];
  permissions: PermissionPolicy;
  systemPrompt: string;
  maxTurns: number;
  maxToolCalls?: number;
  thinkingLevel: ThinkingLevel;
  runTimeoutMs: number;
  noProgressLimit: number;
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
      config.resources,
    ),
  ];

  const mounted = agent.tools.mcpServers.filter(
    (name) => name !== OPENVIKING_SERVER_NAME,
  );
  if (input.generalMcp && mounted.length > 0) {
    const mcpTools = input.generalMcp.listAgentTools(mounted);
    tools.push(...mcpTools);

    const readyNames = new Set(
      input.generalMcp
        .getStatus()
        .filter((entry) => entry.status === "ready")
        .map((entry) => entry.name),
    );
    let anyError = false;
    for (const serverName of mounted) {
      if (readyNames.has(serverName)) {
        continue;
      }
      const status = input.generalMcp
        .getStatus()
        .find((entry) => entry.name === serverName);
      if (status?.status === "error" || status?.enabled) {
        anyError = true;
        console.warn(
          `[mcp] mounted server "${serverName}" is not ready (status=${status?.status ?? "missing"}); continuing with available tools`,
        );
      }
    }
    if (mcpTools.length === 0 && anyError) {
      console.warn(
        "[mcp] all mounted MCP servers failed; run continues with builtin tools only",
      );
    }
  }

  if (input.extraTools) {
    const seen = new Set(tools.map((tool) => tool.name));
    for (const tool of input.extraTools) {
      if (seen.has(tool.name)) {
        continue;
      }
      seen.add(tool.name);
      tools.push(tool);
    }
  }
  if (input.readSkillTool && (input.enabledSkills?.length ?? 0) > 0) {
    tools.push(input.readSkillTool);
  }

  const skillPrompt = formatSkillsForPrompt(input.enabledSkills ?? []);
  const systemPrompt = [
    withEvidencePrompt(agent.systemPrompt, agent.tools.builtin),
    skillPrompt,
  ]
    .filter((part) => part.trim().length > 0)
    .join("\n\n");

  return {
    models: input.models,
    modelRef: agent.model,
    tools,
    permissions: config.permissions,
    systemPrompt,
    maxTurns,
    maxToolCalls,
    thinkingLevel: agent.thinkingLevel ?? "off",
    runTimeoutMs: config.resources.runTimeoutMs,
    noProgressLimit: config.resources.noProgressLimit,
  };
}

function withEvidencePrompt(systemPrompt: string, builtin: string[]): string {
  const hasReadTools = builtin.some((name) =>
    name === "read_file" || name === "list_dir" || name === "search_text",
  );
  if (!hasReadTools) {
    return systemPrompt;
  }
  return [
    systemPrompt,
    "Workspace read tools return EVIDENCE lines with sourceId. Cite those sourceIds. When the user asks to compare documents, end with a fenced diff-report JSON block containing goal, coverage, diffs, pending, and next.",
  ].join("\n\n");
}
