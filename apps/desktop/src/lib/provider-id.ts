import type { AppConfig } from "@agent2026/shared";

const PRESET_PROVIDER_IDS = new Set(["openai", "anthropic", "custom"]);

export function resolveProviderId(
  config: Pick<AppConfig, "providers">,
): string {
  const id = config.providers.default.trim();
  if (id) {
    return id;
  }
  const first = Object.keys(config.providers.entries)[0];
  return first || "openai";
}

export function extraProviderIds(
  config: Pick<AppConfig, "providers"> | null,
): string[] {
  if (!config) {
    return [];
  }
  return Object.keys(config.providers.entries).filter(
    (id) => !PRESET_PROVIDER_IDS.has(id),
  );
}

export function providerFormat(
  config: Pick<AppConfig, "providers"> | null,
  providerId: string,
): "openai_compatible" | "anthropic" {
  if (providerId === "anthropic") {
    return "anthropic";
  }
  const entry = config?.providers.entries[providerId];
  if (entry?.type === "anthropic") {
    return "anthropic";
  }
  return "openai_compatible";
}
