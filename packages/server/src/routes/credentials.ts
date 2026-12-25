import type { FastifyInstance } from "fastify";
import type { CredentialStore as PiCredentialStore } from "@earendil-works/pi-ai";
import {
  putCredentialRequestSchema,
  type AppConfig,
  type CredentialInfo,
  type ListCredentialsResponse,
} from "@agent2026/shared";
import type { CredentialStore } from "../credentials/store.js";
import { mapLegacyProviderId } from "../pi/import-legacy-providers.js";

export type CredentialRouteDeps = {
  store: CredentialStore;
  piCredentials: PiCredentialStore;
  getConfig: () => AppConfig;
};

const BUILTIN_PROVIDER_IDS = new Set(["openai", "anthropic", "custom"]);

function envNameForProvider(
  providerId: string,
  config: AppConfig,
): string | undefined {
  const entry = config.providers.entries[providerId];
  if (typeof entry?.apiKeyEnv === "string" && entry.apiKeyEnv.length > 0) {
    return entry.apiKeyEnv;
  }
  if (providerId === "openai") {
    return "OPENAI_API_KEY";
  }
  if (providerId === "anthropic") {
    return "ANTHROPIC_API_KEY";
  }
  return undefined;
}

function isPiProviderRef(ref: string, config: AppConfig): boolean {
  return BUILTIN_PROVIDER_IDS.has(ref) || ref in config.providers.entries;
}

/** Keep conversation keys on the same remapped id as yaml / models.json. */
function resolvePiCredentialProviderId(ref: string, config: AppConfig): string {
  const entry = config.providers.entries[ref];
  if (entry) {
    return mapLegacyProviderId(ref, entry);
  }
  if (ref !== "custom") {
    return ref;
  }
  const openai = config.providers.entries.openai;
  if (openai && mapLegacyProviderId("custom", openai) === "openai") {
    return "openai";
  }
  return ref;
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
  config: AppConfig,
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
  const envName = envNameForProvider(providerId, config);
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
      items.push(
        await describePiProvider(deps.piCredentials, providerId, config),
      );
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
        return describePiProvider(deps.piCredentials, ref, deps.getConfig());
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
        const providerId = resolvePiCredentialProviderId(ref, deps.getConfig());
        const value = parsed.data.value;
        if (value.length === 0) {
          await deps.piCredentials.delete(providerId);
          if (providerId !== ref) {
            await deps.piCredentials.delete(ref);
          }
        } else {
          await deps.piCredentials.modify(providerId, async () => ({
            type: "api_key",
            key: value,
          }));
          if (providerId !== ref) {
            await deps.piCredentials.delete(ref);
          }
        }
        return describePiProvider(
          deps.piCredentials,
          providerId,
          deps.getConfig(),
        );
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
