import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type ModelsFileProvider = {
  type: "openai_compatible" | "anthropic";
  baseUrl: string;
  models: string[];
  apiKeyEnv?: string;
};

export type ModelsFile = {
  providers: Record<string, ModelsFileProvider>;
};

function isModelsFileProvider(value: unknown): value is ModelsFileProvider {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as {
    type?: unknown;
    baseUrl?: unknown;
    models?: unknown;
    apiKeyEnv?: unknown;
  };
  if (record.type !== "openai_compatible" && record.type !== "anthropic") {
    return false;
  }
  if (typeof record.baseUrl !== "string") {
    return false;
  }
  if (!Array.isArray(record.models)) {
    return false;
  }
  if (
    record.apiKeyEnv !== undefined &&
    (typeof record.apiKeyEnv !== "string" || record.apiKeyEnv.length === 0)
  ) {
    return false;
  }
  return record.models.every((m) => typeof m === "string");
}

export async function readModelsFile(path: string): Promise<ModelsFile> {
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as { providers?: unknown };
    const providers: Record<string, ModelsFileProvider> = {};
    if (
      parsed &&
      typeof parsed === "object" &&
      parsed.providers &&
      typeof parsed.providers === "object" &&
      !Array.isArray(parsed.providers)
    ) {
      for (const [id, entry] of Object.entries(
        parsed.providers as Record<string, unknown>,
      )) {
        if (isModelsFileProvider(entry)) {
          providers[id] = {
            type: entry.type,
            baseUrl: entry.baseUrl,
            models: [...entry.models],
            ...(typeof entry.apiKeyEnv === "string" && entry.apiKeyEnv.length > 0
              ? { apiKeyEnv: entry.apiKeyEnv }
              : {}),
          };
        }
      }
    }
    return { providers };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return { providers: {} };
    }
    throw error;
  }
}

export async function writeModelsFile(
  path: string,
  data: ModelsFile,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}