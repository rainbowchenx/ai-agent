import type { AppConfig } from "@agent2026/shared";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createFileCredentialStore } from "./file-credential-store.js";
import { type ModelsFile, writeModelsFile } from "./models-file.js";

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";

export type LegacyCredentialResolver = {
  resolve(ref: string): string | undefined;
  resolveStored?(ref: string): string | undefined;
};

export type ImportLegacyProvidersInput = {
  config: AppConfig;
  credentials: LegacyCredentialResolver;
  authPath: string;
  modelsPath: string;
  markerPath: string;
};

export type LegacyImportMarker = {
  done: boolean;
};

export async function readLegacyImportMarker(
  markerPath: string,
): Promise<LegacyImportMarker> {
  try {
    const raw = await readFile(markerPath, "utf8");
    const parsed = JSON.parse(raw) as { done?: unknown };
    return { done: parsed.done === true };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return { done: false };
    }
    throw error;
  }
}

async function writeLegacyImportMarker(markerPath: string): Promise<void> {
  await mkdir(dirname(markerPath), { recursive: true });
  await writeFile(markerPath, `${JSON.stringify({ done: true })}\n`, "utf8");
}

export function mapLegacyProviderId(
  entryKey: string,
  entry: AppConfig["providers"]["entries"][string],
): string {
  if (entryKey === "anthropic") {
    return "anthropic";
  }
  if (entryKey === "openai" || entryKey === "custom") {
    if (entry.baseUrl === DEFAULT_OPENAI_BASE_URL) {
      return "openai";
    }
    return entryKey;
  }
  return entryKey;
}

/** Keep yaml UI cache, auth, and models.json on the same remapped provider ids. */
export function remapConfigProviderIds(config: AppConfig): AppConfig {
  const entries: AppConfig["providers"]["entries"] = {};
  const idMap = new Map<string, string>();

  for (const [entryKey, entry] of Object.entries(config.providers.entries)) {
    const providerId = mapLegacyProviderId(entryKey, entry);
    idMap.set(entryKey, providerId);
    entries[providerId] = entry;
  }

  const defaultEntry = config.providers.entries[config.providers.default];
  const defaultId = defaultEntry
    ? mapLegacyProviderId(config.providers.default, defaultEntry)
    : (idMap.get(config.providers.default) ?? config.providers.default);

  const model = config.agents.default.model;
  const slash = model.indexOf("/");
  let nextModel = model;
  if (slash >= 0) {
    const prefix = model.slice(0, slash);
    const mappedPrefix = idMap.get(prefix) ?? prefix;
    nextModel = `${mappedPrefix}/${model.slice(slash + 1)}`;
  }

  return {
    ...config,
    providers: {
      ...config.providers,
      default: defaultId,
      entries,
    },
    agents: {
      ...config.agents,
      default: {
        ...config.agents.default,
        model: nextModel,
      },
    },
  };
}

export function providerCatalogChanged(
  previous: AppConfig,
  next: AppConfig,
): boolean {
  return (
    JSON.stringify(remapConfigProviderIds(previous).providers) !==
    JSON.stringify(remapConfigProviderIds(next).providers)
  );
}

export async function importLegacyProviders(
  input: ImportLegacyProvidersInput,
): Promise<void> {
  const { config, credentials, authPath, modelsPath, markerPath } = input;
  const marker = await readLegacyImportMarker(markerPath);
  if (marker.done) {
    return;
  }

  const authStore = createFileCredentialStore(authPath);
  const models: ModelsFile = { providers: {} };

  for (const [entryKey, entry] of Object.entries(config.providers.entries)) {
    const providerId = mapLegacyProviderId(entryKey, entry);
    const apiKey = credentials.resolveStored
      ? credentials.resolveStored(entry.apiKeyEnv)
      : undefined;
    if (apiKey) {
      await authStore.modify(providerId, async () => ({
        type: "api_key",
        key: apiKey,
      }));
    }

    models.providers[providerId] = {
      type: entry.type,
      baseUrl: entry.baseUrl,
      models: entry.models ? [...entry.models] : [],
      apiKeyEnv: entry.apiKeyEnv,
    };
  }

  await writeModelsFile(modelsPath, models);
  await writeLegacyImportMarker(markerPath);
}