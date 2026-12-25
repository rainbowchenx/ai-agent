import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  McpClient,
  StdioTransport,
  StreamableHttpTransport,
  type Tool,
} from "@earendil-works/pi-mcp";
import type {
  AppConfig,
  McpServerConfig,
  McpServerStatusView,
} from "@agent2026/shared";
import { OPENVIKING_SERVER_NAME } from "../openviking/constants.js";
import { mcpToolsToAgentTools, namespacedToolName } from "./mcp-tools.js";

export type GeneralMcpClientFactory = {
  connect(name: string, config: McpServerConfig): Promise<McpClient>;
};

export type GeneralMcpSupervisor = {
  reconcile(config: AppConfig): Promise<void>;
  getStatus(): McpServerStatusView[];
  refreshTools(serverName: string): Promise<void>;
  shutdown(): Promise<void>;
  listAgentTools(mounted: string[]): AgentTool[];
};

type McpSessionStatus = McpServerStatusView["status"];

type StatusTool = {
  name: string;
  description?: string;
};

type Entry = {
  configKey: string;
  fingerprint: string;
  enabled: boolean;
  transport: "stdio" | "http";
  config: McpServerConfig;
  status: McpSessionStatus;
  lastError?: string;
  client: McpClient | null;
  agentTools: AgentTool[];
  statusTools: StatusTool[];
};

const DEFAULT_INHERITED_ENV_VARS =
  process.platform === "win32"
    ? [
        "APPDATA",
        "HOMEDRIVE",
        "HOMEPATH",
        "LOCALAPPDATA",
        "PATH",
        "PROCESSOR_ARCHITECTURE",
        "SYSTEMDRIVE",
        "SYSTEMROOT",
        "TEMP",
        "USERNAME",
        "USERPROFILE",
        "PROGRAMFILES",
      ]
    : ["HOME", "LOGNAME", "PATH", "SHELL", "TERM", "USER"];

export const SSE_UNSUPPORTED_MESSAGE =
  "SSE transport is unsupported; user HTTP MCP accepts Streamable HTTP only";

/** SDK-equivalent whitelist plus per-server config env. Does not inherit process secrets. */
export function stdioMcpSpawnEnv(
  configEnv?: Record<string, string>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of DEFAULT_INHERITED_ENV_VARS) {
    const value = process.env[key];
    if (value === undefined || value.startsWith("()")) {
      continue;
    }
    env[key] = value;
  }
  if (configEnv) {
    Object.assign(env, configEnv);
  }
  return env;
}

const defaultFactory: GeneralMcpClientFactory = {
  async connect(name, config) {
    const client = new McpClient({
      name: `agent2026-mcp-${name}`,
      version: "0.0.0",
    });
    if (config.transport === "stdio") {
      await client.connect(
        new StdioTransport({
          command: config.command,
          args: config.args,
          env: stdioMcpSpawnEnv(config.env),
          inheritEnv: false,
          cwd: config.cwd ?? undefined,
        }),
      );
    } else {
      if (config.httpSubtype === "sse") {
        throw new Error(SSE_UNSUPPORTED_MESSAGE);
      }
      await client.connect(
        new StreamableHttpTransport({
          url: config.url,
          headers: config.headers,
        }),
      );
    }
    return client;
  },
};

export function createGeneralMcpSupervisor(
  factory: GeneralMcpClientFactory = defaultFactory,
): GeneralMcpSupervisor {
  const entries = new Map<string, Entry>();
  let shutDown = false;

  async function closeEntry(entry: Entry): Promise<void> {
    if (entry.client) {
      await entry.client.close().catch(() => undefined);
      entry.client = null;
    }
    if (entry.status !== "disabled") {
      entry.status = "closed";
    }
    entry.agentTools = [];
    entry.statusTools = [];
  }

  return {
    async reconcile(config) {
      if (shutDown) {
        return;
      }

      const servers = config.mcpServers ?? {};
      const keep = new Set(Object.keys(servers));

      for (const [name, entry] of entries) {
        if (!keep.has(name) || name === OPENVIKING_SERVER_NAME) {
          await closeEntry(entry);
          entries.delete(name);
        }
      }

      for (const [name, serverConfig] of Object.entries(servers)) {
        if (name === OPENVIKING_SERVER_NAME) {
          continue;
        }

        const fingerprint = fingerprintConfig(serverConfig);
        const existing = entries.get(name);

        if (!serverConfig.enabled) {
          if (existing) {
            await closeEntry(existing);
            existing.enabled = false;
            existing.fingerprint = fingerprint;
            existing.transport = serverConfig.transport;
            existing.config = serverConfig;
            existing.status = "disabled";
            existing.lastError = undefined;
            existing.client = null;
            existing.agentTools = [];
            existing.statusTools = [];
          } else {
            entries.set(name, {
              configKey: name,
              fingerprint,
              enabled: false,
              transport: serverConfig.transport,
              config: serverConfig,
              status: "disabled",
              client: null,
              agentTools: [],
              statusTools: [],
            });
          }
          continue;
        }

        if (
          existing &&
          existing.enabled &&
          existing.fingerprint === fingerprint &&
          (existing.status === "ready" ||
            existing.status === "connecting" ||
            existing.status === "error")
        ) {
          existing.config = serverConfig;
          continue;
        }

        if (existing) {
          await closeEntry(existing);
        }

        const opened = await openEntry(name, serverConfig, factory);
        entries.set(name, {
          configKey: name,
          fingerprint,
          enabled: true,
          transport: serverConfig.transport,
          config: serverConfig,
          ...opened,
        });
      }
    },

    getStatus() {
      return [...entries.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, entry]) => toStatusView(name, entry));
    },

    async refreshTools(serverName) {
      const entry = entries.get(serverName);
      if (!entry) {
        throw new Error(`Unknown MCP server: ${serverName}`);
      }
      if (!entry.enabled) {
        throw new Error(`MCP server "${serverName}" is disabled`);
      }
      if (!entry.client) {
        const reopened = await openEntry(serverName, entry.config, factory);
        entry.client = reopened.client;
        entry.status = reopened.status;
        entry.lastError = reopened.lastError;
        entry.agentTools = reopened.agentTools;
        entry.statusTools = reopened.statusTools;
        if (!entry.client) {
          const message = entry.lastError ?? "connection failed";
          throw new Error(
            `Failed to refresh MCP tools for "${serverName}": ${message}`,
          );
        }
      }
      try {
        const listed = await entry.client.listTools();
        entry.agentTools = await mcpToolsToAgentTools(
          serverName,
          entry.client,
          listed,
        );
        entry.statusTools = toStatusTools(serverName, listed);
        entry.status = "ready";
        entry.lastError = undefined;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Failed to refresh MCP tools for "${serverName}": ${message}`,
        );
      }
    },

    listAgentTools(mounted) {
      const mountedSet = new Set(mounted);
      const tools: AgentTool[] = [];
      for (const [name, entry] of entries) {
        if (!mountedSet.has(name) || !entry.enabled || entry.status !== "ready") {
          continue;
        }
        tools.push(...entry.agentTools);
      }
      return tools.sort((a, b) => a.name.localeCompare(b.name));
    },

    async shutdown() {
      shutDown = true;
      const all = [...entries.values()];
      entries.clear();
      await Promise.all(all.map((entry) => closeEntry(entry)));
    },
  };
}

async function openEntry(
  name: string,
  config: McpServerConfig,
  factory: GeneralMcpClientFactory,
): Promise<
  Pick<Entry, "client" | "status" | "lastError" | "agentTools" | "statusTools">
> {
  let client: McpClient | null = null;
  try {
    if (config.transport === "http" && config.httpSubtype === "sse") {
      throw new Error(SSE_UNSUPPORTED_MESSAGE);
    }
    client = await factory.connect(name, config);
    const listed = await client.listTools();
    const agentTools = await mcpToolsToAgentTools(name, client, listed);
    return {
      client,
      status: "ready",
      agentTools,
      statusTools: toStatusTools(name, listed),
    };
  } catch (error) {
    if (client) {
      await client.close().catch(() => undefined);
    }
    const message = error instanceof Error ? error.message : String(error);
    return {
      client: null,
      status: "error",
      lastError: message,
      agentTools: [],
      statusTools: [],
    };
  }
}

function toStatusTools(serverName: string, tools: Tool[]): StatusTool[] {
  return tools.map((tool) => ({
    name: namespacedToolName(serverName, tool.name),
    description: tool.description || undefined,
  }));
}

function fingerprintConfig(config: McpServerConfig): string {
  return JSON.stringify(config);
}

function toStatusView(name: string, entry: Entry): McpServerStatusView {
  if (!entry.enabled) {
    return {
      name,
      enabled: false,
      transport: entry.transport,
      status: "disabled",
      toolCount: 0,
      tools: [],
    };
  }

  if (entry.status === "error") {
    return {
      name,
      enabled: true,
      transport: entry.transport,
      status: "error",
      toolCount: 0,
      tools: [],
      lastError: entry.lastError,
    };
  }

  if (!entry.client || entry.status === "closed") {
    return {
      name,
      enabled: true,
      transport: entry.transport,
      status: "closed",
      toolCount: 0,
      tools: [],
    };
  }

  return {
    name,
    enabled: true,
    transport: entry.transport,
    status: entry.status,
    toolCount: entry.statusTools.length,
    tools: entry.statusTools,
    lastError: entry.lastError,
  };
}