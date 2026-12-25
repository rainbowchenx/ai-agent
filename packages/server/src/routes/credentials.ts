import type { FastifyInstance } from "fastify";
import type { CredentialStore as PiCredentialStore } from "@earendil-works/pi-ai";
import {
  putCredentialRequestSchema,
  type AppConfig,
  type CredentialInfo,
  type ListCredentialsResponse,
} from "@agent2026/shared";
import type { CredentialStore } from "../credentials/store.js";

export type CredentialRouteDeps = {
  store: CredentialStore;
  piCredentials: PiCredentialStore;
  getConfig: () => AppConfig;
};

const BUILTIN_PROVIDER_IDS = new Set(["openai", "anthropic", "custom"]);

const ENV_FALLBACK: Record<string, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
};

function isPiProviderRef(ref: string, config: AppConfig): boolean {
  return BUILTIN_PROVIDER_IDS.has(ref) || ref in config.providers.entries;
}

function yamlRefsFromConfig(config: AppConfig): string[] {
  const refs = new Set<string>();
  const embeddingEnv = config.openviking?.embedding?.apiKeyEnv;
  if (embeddingEnv) {
    refs.add(embeddingEnv);
  }
  return [...refs];
}

function providerIdsFromConfig(config: AppConfig): string[] {
  const ids = new Set<string>(Object.keys(config.providers.entries));
  for (const id of BUILTIN_PROVIDER_IDS) {
    ids.add(id);
  }
  return [...ids];
}

function piInfo(
  providerId: string,
  configured: boolean,
  source?: CredentialInfo["source"],
): CredentialInfo {
  return {
    ref: providerId,
    configured,
    set: configured,
    ...(source ? { source } : {}),
    writable: true,
  };
}

async function describePiProvider(
  piCredentials: PiCredentialStore,
  providerId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CredentialInfo> {
  const stored = await piCredentials.read(providerId);
  const key =
    stored && stored.type === "api_key" && typeof stored.key === "string"
      ? stored.key
      : undefined;
  if (key && key.length > 0) {
    return piInfo(providerId, true, "credentials");
  }
  const envName = ENV_FALLBACK[providerId];
  const envValue = envName ? env[envName] : undefined;
  if (typeof envValue === "string" && envValue.length > 0) {
    return piInfo(providerId, true, "env");
  }
  return piInfo(providerId, false);
}

function describeYaml(store: CredentialStore, ref: string): CredentialInfo {
  const info = store.describe(ref);
  return { ...info, set: info.configured };
}

export function registerCredentialRoutes(
  app: FastifyInstance,
  deps: CredentialRouteDeps,
): void {
  app.get("/credentials", async (): Promise<ListCredentialsResponse> => {
    const config = deps.getConfig();
    const items: CredentialInfo[] = [];
    for (const providerId of providerIdsFromConfig(config)) {
      items.push(await describePiProvider(deps.piCredentials, providerId));
    }
    for (const ref of yamlRefsFromConfig(config)) {
      items.push(describeYaml(deps.store, ref));
    }
    return { items };
  });

  app.get<{ Params: { ref: string } }>(
    "/credentials/:ref",
    async (request): Promise<CredentialInfo> => {
      const ref = decodeURIComponent(request.params.ref);
      if (isPiProviderRef(ref, deps.getConfig())) {
        return describePiProvider(deps.piCredentials, ref);
      }
      return describeYaml(deps.store, ref);
    },
  );

  app.put<{ Params: { ref: string } }>(
    "/credentials/:ref",
    async (request, reply) => {
      const ref = decodeURIComponent(request.params.ref);
      const parsed = putCredentialRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "invalid_credential",
          message: parsed.error.message,
        });
      }

      if (isPiProviderRef(ref, deps.getConfig())) {
        const value = parsed.data.value;
        if (value.length === 0) {
          await deps.piCredentials.delete(ref);
        } else {
          await deps.piCredentials.modify(ref, async () => ({
            type: "api_key",
            key: value,
          }));
        }
        return describePiProvider(deps.piCredentials, ref);
      }

      const current = deps.store.describe(ref);
      if (!current.writable) {
        return reply.code(409).send({
          error: "credential_not_writable",
          message: `Credential "${ref}" is supplied by the process environment`,
        });
      }
      deps.store.set(ref, parsed.data.value);
      return describeYaml(deps.store, ref);
    },
  );
}
