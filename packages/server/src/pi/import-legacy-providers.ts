import type { AppConfig } from "@agent2026/shared";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createFileCredentialStore } from "./file-credential-store.js";
import { type ModelsFile, writeModelsFile } from "./models-file.js";

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";

export type LegacyCredentialResolver = {
  resolve(ref: string): string | undefined;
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

function mapLegacyProviderId(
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
    const apiKey = credentials.resolve(entry.apiKeyEnv);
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
    };
  }

  await writeModelsFile(modelsPath, models);
  await writeLegacyImportMarker(markerPath);
}