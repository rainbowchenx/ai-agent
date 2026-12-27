import { parse as parseYaml } from "yaml";
import { z } from "zod";

const builtinToolNameSchema = z.enum([
  "http_fetch",
  "read_file",
  "list_dir",
  "search_text",
]);

const openaiCompatibleProviderSchema = z.object({
  type: z.literal("openai_compatible"),
  baseUrl: z.string().url(),
  apiKeyEnv: z.string().min(1),
  models: z.array(z.string().min(1)).optional(),
});

const anthropicProviderSchema = z.object({
  type: z.literal("anthropic"),
  baseUrl: z.string().url(),
  apiKeyEnv: z.string().min(1),
  models: z.array(z.string().min(1)).optional(),
});

const providerEntrySchema = z.discriminatedUnion("type", [
  openaiCompatibleProviderSchema,
  anthropicProviderSchema,
]);

const agentToolsSchema = z.object({
  builtin: z.array(builtinToolNameSchema),
  mcpServers: z.array(z.string().min(1)),
  sidecars: z.array(z.string().min(1)),
});

const agentConfigSchema = z.object({
  model: z.string().min(1),
  systemPrompt: z.string(),
  tools: agentToolsSchema,
  maxTurns: z.number().int().positive().optional(),
  maxToolCalls: z.number().int().positive().nullable().optional(),
  thinkingLevel: z
    .enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"])
    .optional(),
});

const mcpServerNamePattern = /^[a-zA-Z0-9_-]+$/;

const httpResourceLimitsSchema = z.object({
  timeoutMs: z.number().int().positive().default(30_000),
  maxTimeoutMs: z.number().int().positive().default(60_000),
  maxResponseBytes: z.number().int().positive().default(262_144),
  maxRedirects: z.number().int().nonnegative().default(3),
  allowHosts: z.array(z.string().min(1)).default([]),
});

const resourceLimitsSchema = z.object({
  maxFileBytes: z.number().int().positive().default(1_048_576),
  runTimeoutMs: z.number().int().positive().default(180_000),
  noProgressLimit: z.number().int().positive().default(3),
  http: httpResourceLimitsSchema.default({
    timeoutMs: 30_000,
    maxTimeoutMs: 60_000,
    maxResponseBytes: 262_144,
    maxRedirects: 3,
    allowHosts: [],
  }),
});

export function defaultResourceLimits(): ResourceLimits {
  return {
    maxFileBytes: 1_048_576,
    runTimeoutMs: 180_000,
    noProgressLimit: 3,
    http: {
      timeoutMs: 30_000,
      maxTimeoutMs: 60_000,
      maxResponseBytes: 262_144,
      maxRedirects: 3,
      allowHosts: [],
    },
  };
}

const mcpStdioServerSchema = z.object({
  transport: z.literal("stdio"),
  command: z.string().min(1),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().nullable().optional(),
  enabled: z.boolean().default(true),
});

const mcpHttpServerSchema = z.object({
  transport: z.literal("http"),
  url: z.string().url(),
  headers: z.record(z.string(), z.string()).optional(),
  httpSubtype: z.enum(["streamable", "sse"]).default("streamable"),
  enabled: z.boolean().default(true),
});

export const mcpServerConfigSchema = z.discriminatedUnion("transport", [
  mcpStdioServerSchema,
  mcpHttpServerSchema,
]);

export const appConfigSchema = z
  .object({
    providers: z.object({
      default: z.string().min(1),
      entries: z.record(z.string(), providerEntrySchema),
    }),
    agents: z.object({
      default: agentConfigSchema,
    }),
    mcpServers: z.record(z.string(), mcpServerConfigSchema).optional(),
    permissions: z.object({
      mode: z.enum(["default", "ask_all", "allowlist"]),
      allowlist: z.array(z.string()),
    }),
    a2a: z.object({
      enabled: z.boolean(),
    }),
    resources: resourceLimitsSchema.default(defaultResourceLimits()),
    openviking: z
      .object({
        embedding: z
          .object({
            baseUrl: z.string().min(1),
            model: z.string().min(1),
            apiKeyEnv: z.string().min(1),
            dimension: z.number().int().positive().optional(),
            provider: z.enum(["openai", "volcengine"]).optional(),
          })
          .optional(),
        /** @deprecated Prefer `embedding.model`; kept for read compatibility. */
        embeddingModel: z.string().min(1).optional(),
        vlmModel: z.string().min(1).optional(),
        /** @deprecated Prefer `embedding.dimension`. */
        embeddingDimension: z.number().int().positive().optional(),
        autoDistill: z.boolean().default(true),
        autoRecall: z.boolean().default(true),
      })
      .optional(),
  })
  .superRefine((config, ctx) => {
    const { default: defaultProvider, entries } = config.providers;

    if (!entries[defaultProvider]) {
      ctx.addIssue({
        code: "custom",
        message: `providers.default "${defaultProvider}" must exist in providers.entries`,
        path: ["providers", "default"],
      });
    }

    const modelProvider = config.agents.default.model.split("/")[0];

    if (!entries[modelProvider]) {
      ctx.addIssue({
        code: "custom",
        message: `agents.default.model references unknown provider "${modelProvider}"`,
        path: ["agents", "default", "model"],
      });
    }

    if (config.mcpServers) {
      for (const serverName of Object.keys(config.mcpServers)) {
        if (!mcpServerNamePattern.test(serverName)) {
          ctx.addIssue({
            code: "custom",
            message: `mcpServers key "${serverName}" must match [a-zA-Z0-9_-]+`,
            path: ["mcpServers", serverName],
          });
        }
      }
    }

    const referencedMcpServers = config.agents.default.tools.mcpServers;

    if (referencedMcpServers.length > 0) {
      if (!config.mcpServers) {
        ctx.addIssue({
          code: "custom",
          message:
            "agents.default.tools.mcpServers references MCP servers but top-level mcpServers block is missing",
          path: ["mcpServers"],
        });
      } else {
        for (const serverName of referencedMcpServers) {
          if (!config.mcpServers[serverName]) {
            ctx.addIssue({
              code: "custom",
              message: `agents.default.tools.mcpServers references unknown mcpServers entry "${serverName}"`,
              path: ["agents", "default", "tools", "mcpServers"],
            });
          }
        }
      }
    }
  });

export type AppConfig = z.infer<typeof appConfigSchema>;
export type ResourceLimits = z.infer<typeof resourceLimitsSchema>;
export type ProviderEntry = z.infer<typeof providerEntrySchema>;
export type BuiltinToolName = z.infer<typeof builtinToolNameSchema>;
export type McpServerConfig = z.infer<typeof mcpServerConfigSchema>;
export type McpStdioServerConfig = z.infer<typeof mcpStdioServerSchema>;
export type McpHttpServerConfig = z.infer<typeof mcpHttpServerSchema>;
export type McpTransportKind = McpServerConfig["transport"];

export function defaultAppConfig(): AppConfig {
  const baseUrl =
    (typeof process !== "undefined" && process.env.OPENAI_BASE_URL) ||
    "https://api.openai.com/v1";

  return {
    providers: {
      default: "openai",
      entries: {
        openai: {
          type: "openai_compatible",
          baseUrl,
          apiKeyEnv: "OPENAI_API_KEY",
          models: ["gpt-4.1"],
        },
      },
    },
    agents: {
      default: {
        model: "openai/gpt-4.1",
        systemPrompt: "You are a helpful assistant.",
        tools: {
          builtin: ["http_fetch", "read_file", "list_dir", "search_text"],
          mcpServers: [],
          sidecars: [],
        },
      },
    },
    permissions: {
      mode: "default",
      allowlist: [],
    },
    a2a: {
      enabled: false,
    },
    resources: defaultResourceLimits(),
  };
}

export function parseAppConfig(input: unknown): AppConfig {
  return appConfigSchema.parse(input);
}

export function parseAppConfigYaml(yamlText: string): AppConfig {
  const parsed = parseYaml(yamlText);
  return parseAppConfig(parsed);
}
