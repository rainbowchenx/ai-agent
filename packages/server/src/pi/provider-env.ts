const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";

export const OFFICIAL_ANTHROPIC_ENV_NAMES = [
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_OAUTH_TOKEN",
  "ANTHROPIC_API_KEY",
] as const;

export type ProviderEnvLookup = {
  providerId: string;
  type?: "openai_compatible" | "anthropic";
  baseUrl?: string;
  apiKeyEnv?: string;
};

function normalizeBaseUrl(
  type: ProviderEnvLookup["type"],
  baseUrl: string,
): string {
  let normalized = baseUrl.trim().replace(/\/+$/, "");
  if (type === "anthropic" && /\/v1$/i.test(normalized)) {
    normalized = normalized.slice(0, -3).replace(/\/+$/, "");
  }
  return normalized;
}

function configuredApiKeyEnv(apiKeyEnv: string | undefined): string | undefined {
  return typeof apiKeyEnv === "string" && apiKeyEnv.length > 0
    ? apiKeyEnv
    : undefined;
}

function uniqueEnvNames(names: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    out.push(name);
  }
  return out;
}

export function isOfficialOpenAiProvider(input: ProviderEnvLookup): boolean {
  if (input.providerId !== "openai") {
    return false;
  }
  if (!input.baseUrl) {
    return true;
  }
  return (
    normalizeBaseUrl("openai_compatible", input.baseUrl) ===
    DEFAULT_OPENAI_BASE_URL
  );
}

export function isOfficialAnthropicProvider(input: ProviderEnvLookup): boolean {
  if (input.providerId !== "anthropic") {
    return false;
  }
  if (!input.baseUrl) {
    return true;
  }
  return (
    normalizeBaseUrl("anthropic", input.baseUrl) === DEFAULT_ANTHROPIC_BASE_URL
  );
}

/** Ordered env names shared by runtime auth, GET /credentials, and OV chat keys. */
export function envNamesForProviderAuth(input: ProviderEnvLookup): string[] {
  const configured = configuredApiKeyEnv(input.apiKeyEnv);
  if (isOfficialOpenAiProvider(input)) {
    return uniqueEnvNames([configured, "OPENAI_API_KEY"]);
  }
  if (isOfficialAnthropicProvider(input)) {
    return uniqueEnvNames([configured, ...OFFICIAL_ANTHROPIC_ENV_NAMES]);
  }
  return configured ? [configured] : [];
}

export function firstEnvValue(
  names: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  for (const name of names) {
    const value = env[name];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return undefined;
}
