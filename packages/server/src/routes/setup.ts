import type { FastifyInstance } from "fastify";
import type { CredentialStore as PiCredentialStore } from "@earendil-works/pi-ai";
import type { Models } from "@earendil-works/pi-ai";
import type {
  AppConfig,
  SetupProbeResponse,
  SetupSampleWorkspaceResponse,
  SetupStatusResponse,
} from "@agent2026/shared";
import { missingCompareTools } from "@agent2026/shared";
import { dirname, join } from "node:path";
import { completeText, parseModelRef } from "../pi/complete-text.js";
import {
  envNamesForProviderAuth,
  firstEnvValue,
} from "../pi/provider-env.js";
import { writeSampleWorkspace, SAMPLE_FILES } from "../setup/sample-workspace.js";
import { describeDestinations } from "../privacy/destinations.js";
import type { WorkspaceTrustStore } from "../workspace/workspace-trust.js";

export type SetupRouteDeps = {
  getConfig: () => AppConfig;
  setConfig: (next: AppConfig) => void;
  models: Models;
  piCredentials: PiCredentialStore;
  trust: WorkspaceTrustStore;
  configPath: string;
};

export function registerSetupRoutes(
  app: FastifyInstance,
  deps: SetupRouteDeps,
): void {
  app.get("/setup/status", async (): Promise<SetupStatusResponse> => {
    return buildStatus(deps);
  });

  app.post("/setup/probe", async (_request, reply): Promise<SetupProbeResponse> => {
    const config = deps.getConfig();
    try {
      const text = await completeText({
        models: deps.models,
        modelRef: config.agents.default.model,
        system: "Reply with exactly: pong",
        user: "ping",
        signal: AbortSignal.timeout(15_000),
      });
      return {
        ok: true,
        message: text.trim() ? "模型连通正常" : "模型已响应",
      };
    } catch (err) {
      const message = sanitizeSetupError(
        err instanceof Error ? err.message : String(err),
      );
      return reply.code(400).send({ ok: false, message });
    }
  });

  app.post(
    "/setup/sample-workspace",
    async (): Promise<SetupSampleWorkspaceResponse> => {
      const root = sampleWorkspacePath(deps.configPath);
      const files = await writeSampleWorkspace(root);
      await deps.trust.trust(root);
      const config = deps.getConfig();
      const builtin = [...config.agents.default.tools.builtin];
      for (const name of ["read_file", "list_dir", "search_text"] as const) {
        if (!builtin.includes(name)) {
          builtin.push(name);
        }
      }
      deps.setConfig({
        ...config,
        agents: {
          ...config.agents,
          default: {
            ...config.agents.default,
            tools: {
              ...config.agents.default.tools,
              builtin,
            },
          },
        },
      });
      return { path: root, files };
    },
  );
}

async function buildStatus(deps: SetupRouteDeps): Promise<SetupStatusResponse> {
  const config = deps.getConfig();
  const { provider } = parseModelRef(config.agents.default.model);
  const sampleWorkspacePathValue = sampleWorkspacePath(deps.configPath);
  return {
    modelReady: await isModelReady(deps.piCredentials, provider, config),
    workspaceReady: deps.trust.list().length > 0,
    compareToolsReady:
      missingCompareTools(config.agents.default.tools.builtin).length === 0,
    providerId: provider,
    model: config.agents.default.model,
    destinations: describeDestinations(config),
    sampleWorkspacePath: sampleWorkspacePathValue,
    sampleFiles: [...SAMPLE_FILES],
  };
}

async function isModelReady(
  piCredentials: PiCredentialStore,
  providerId: string,
  config: AppConfig,
): Promise<boolean> {
  const stored = await piCredentials.read(providerId);
  if (stored && stored.type === "api_key" && stored.key) {
    return true;
  }
  const entry = config.providers.entries[providerId];
  return Boolean(
    firstEnvValue(
      envNamesForProviderAuth({
        providerId,
        type: entry?.type,
        baseUrl: entry?.baseUrl,
        apiKeyEnv: entry?.apiKeyEnv,
      }),
    ),
  );
}

function sampleWorkspacePath(configPath: string): string {
  return join(dirname(configPath), "sample-workspace");
}

function sanitizeSetupError(message: string): string {
  return message
    .replace(/sk-[A-Za-z0-9_\-]+/g, "[redacted]")
    .replace(/(api[_-]?key|token|secret)\s*[:=]\s*\S+/gi, "$1=[redacted]");
}
