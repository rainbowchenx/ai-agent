import {
  createModels,
  createProvider,
  envApiKeyAuth,
  type CredentialStore,
  type Model,
  type MutableModels,
  type Provider,
} from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIDecisionsApi } from "@earendil-works/pi-ai/api/openai-decisions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import {
  type ModelsFile,
  type ModelsFileProvider,
} from "./models-file.js";

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";

const ZERO_COST = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
} as const;

export function normalizeProviderBaseUrl(
  type: ModelsFileProvider["type"],
  baseUrl: string,
): string {
  let normalized = baseUrl.trim().replace(/\/+$/, "");
  if (type === "anthropic" && /\/v1$/i.test(normalized)) {
    normalized = normalized.slice(0, -3).replace(/\/+$/, "");
  }
  return normalized;
}

function officialBaseUrl(entry: ModelsFileProvider): string {
  return entry.type === "anthropic"
    ? DEFAULT_ANTHROPIC_BASE_URL
    : DEFAULT_OPENAI_BASE_URL;
}

function shouldRegisterCustomProvider(
  providerId: string,
  entry: ModelsFileProvider,
): boolean {
  if (providerId !== "openai" && providerId !== "anthropic") {
    return true;
  }
  return (
    normalizeProviderBaseUrl(entry.type, entry.baseUrl) !== officialBaseUrl(entry)
  );
}

function openAiCompatibleModels(
  providerId: string,
  entry: ModelsFileProvider,
): Model<"openai-completions">[] {
  const baseUrl = entry.baseUrl.replace(/\/+$/, "");
  return entry.models.map((id) => ({
    id,
    name: id,
    api: "openai-completions",
    provider: providerId,
    baseUrl,
    reasoning: false,
    input: ["text"],
    cost: { ...ZERO_COST },
    contextWindow: 128000,
    maxTokens: 32000,
  }));
}

function anthropicCustomModels(
  providerId: string,
  entry: ModelsFileProvider,
): Model<"anthropic-messages">[] {
  const baseUrl = normalizeProviderBaseUrl("anthropic", entry.baseUrl);
  return entry.models.map((id) => ({
    id,
    name: id,
    api: "anthropic-messages",
    provider: providerId,
    baseUrl,
    reasoning: true,
    input: ["text"],
    cost: { ...ZERO_COST },
    contextWindow: 200000,
    maxTokens: 64000,
  }));
}

const EXTRA_OFFICIAL_MAX_TOKENS = 8192;

function extraOfficialOpenAiModels(
  builtin: Provider,
  listed: string[],
): Model<"openai-responses">[] {
  const existing = new Set(builtin.getModels().map((model) => model.id));
  return listed
    .filter((id) => !existing.has(id))
    .map((id) => ({
      id,
      name: id,
      api: "openai-responses" as const,
      provider: "openai",
      baseUrl: DEFAULT_OPENAI_BASE_URL,
      reasoning: false,
      input: ["text"],
      cost: { ...ZERO_COST },
      contextWindow: 128000,
      maxTokens: EXTRA_OFFICIAL_MAX_TOKENS,
    }));
}

function extraOfficialAnthropicModels(
  builtin: Provider,
  listed: string[],
): Model<"anthropic-messages">[] {
  const existing = new Set(builtin.getModels().map((model) => model.id));
  return listed
    .filter((id) => !existing.has(id))
    .map((id) => ({
      id,
      name: id,
      api: "anthropic-messages" as const,
      provider: "anthropic",
      baseUrl: DEFAULT_ANTHROPIC_BASE_URL,
      reasoning: false,
      input: ["text"],
      cost: { ...ZERO_COST },
      contextWindow: 200000,
      maxTokens: EXTRA_OFFICIAL_MAX_TOKENS,
    }));
}

function mergeOfficialOpenAiProvider(
  builtin: Provider,
  listed: string[],
): Provider {
  const extras = extraOfficialOpenAiModels(builtin, listed);
  if (extras.length === 0) {
    return builtin;
  }
  return createProvider({
    id: "openai",
    name: builtin.name,
    baseUrl: builtin.baseUrl,
    auth: builtin.auth,
    models: [...(builtin.getAllModels?.() ?? builtin.getModels()), ...extras],
    api: openAIResponsesApi(),
    classifiers: {
      "openai-decisions": openAIDecisionsApi(),
    },
    filterAllModels: builtin.filterAllModels,
  });
}

function mergeOfficialAnthropicProvider(
  builtin: Provider,
  listed: string[],
): Provider {
  const extras = extraOfficialAnthropicModels(builtin, listed);
  if (extras.length === 0) {
    return builtin;
  }
  return createProvider({
    id: "anthropic",
    name: builtin.name,
    baseUrl: builtin.baseUrl,
    auth: builtin.auth,
    models: [...builtin.getModels(), ...extras],
    api: anthropicMessagesApi(),
  });
}

function envVarsForProvider(
  providerId: string,
  entry: ModelsFileProvider,
): string[] {
  if (typeof entry.apiKeyEnv === "string" && entry.apiKeyEnv.length > 0) {
    return [entry.apiKeyEnv];
  }
  if (providerId === "openai") {
    return ["OPENAI_API_KEY"];
  }
  if (providerId === "anthropic") {
    return ["ANTHROPIC_API_KEY"];
  }
  return [];
}

function authForProvider(
  providerId: string,
  entry: ModelsFileProvider,
) {
  return {
    apiKey: envApiKeyAuth(
      `${providerId} API key`,
      envVarsForProvider(providerId, entry),
    ),
  };
}

function registerCustomProvider(
  models: MutableModels,
  providerId: string,
  entry: ModelsFileProvider,
): void {
  if (entry.type === "anthropic") {
    const baseUrl = normalizeProviderBaseUrl("anthropic", entry.baseUrl);
    models.setProvider(
      createProvider({
        id: providerId,
        name: providerId,
        baseUrl,
        auth: authForProvider(providerId, entry),
        models: anthropicCustomModels(providerId, { ...entry, baseUrl }),
        api: anthropicMessagesApi(),
      }),
    );
    return;
  }

  models.setProvider(
    createProvider({
      id: providerId,
      name: providerId,
      baseUrl: entry.baseUrl,
      auth: authForProvider(providerId, entry),
      models: openAiCompatibleModels(providerId, entry),
      api: openAICompletionsApi(),
    }),
  );
}

export function createAppModels(input: {
  credentials: CredentialStore;
  modelsFile: ModelsFile;
}): MutableModels {
  const models = createModels({ credentials: input.credentials });
  const openai = openaiProvider();
  const anthropic = anthropicProvider();
  models.setProvider(openai);
  models.setProvider(anthropic);

  for (const [providerId, entry] of Object.entries(input.modelsFile.providers)) {
    if (shouldRegisterCustomProvider(providerId, entry)) {
      registerCustomProvider(models, providerId, entry);
      continue;
    }
    if (providerId === "openai") {
      models.setProvider(mergeOfficialOpenAiProvider(openai, entry.models));
    }
    if (providerId === "anthropic") {
      models.setProvider(mergeOfficialAnthropicProvider(anthropic, entry.models));
    }
  }

  return models;
}
