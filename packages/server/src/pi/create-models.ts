import {
  createModels,
  createProvider,
  envApiKeyAuth,
  type CredentialStore,
  type Model,
  type MutableModels,
} from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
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

function shouldRegisterCustomProvider(
  providerId: string,
  entry: ModelsFileProvider,
): boolean {
  if (providerId !== "openai" && providerId !== "anthropic") {
    return true;
  }
  const defaultBaseUrl =
    entry.type === "anthropic"
      ? DEFAULT_ANTHROPIC_BASE_URL
      : DEFAULT_OPENAI_BASE_URL;
  return entry.baseUrl !== defaultBaseUrl;
}

function openAiCompatibleModels(
  providerId: string,
  entry: ModelsFileProvider,
): Model<"openai-completions">[] {
  return entry.models.map((id) => ({
    id,
    name: id,
    api: "openai-completions",
    provider: providerId,
    baseUrl: entry.baseUrl,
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
  return entry.models.map((id) => ({
    id,
    name: id,
    api: "anthropic-messages",
    provider: providerId,
    baseUrl: entry.baseUrl,
    reasoning: true,
    input: ["text"],
    cost: { ...ZERO_COST },
    contextWindow: 200000,
    maxTokens: 64000,
  }));
}

function authForProvider(
  providerId: string,
  entry: ModelsFileProvider,
) {
  if (entry.type === "anthropic") {
    return {
      apiKey: envApiKeyAuth(`${providerId} API key`, ["ANTHROPIC_API_KEY"]),
    };
  }
  return {
    apiKey: envApiKeyAuth(`${providerId} API key`, ["OPENAI_API_KEY"]),
  };
}

function registerCustomProvider(
  models: MutableModels,
  providerId: string,
  entry: ModelsFileProvider,
): void {
  if (entry.type === "anthropic") {
    models.setProvider(
      createProvider({
        id: providerId,
        name: providerId,
        baseUrl: entry.baseUrl,
        auth: authForProvider(providerId, entry),
        models: anthropicCustomModels(providerId, entry),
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
  models.setProvider(openaiProvider());
  models.setProvider(anthropicProvider());

  for (const [providerId, entry] of Object.entries(input.modelsFile.providers)) {
    if (shouldRegisterCustomProvider(providerId, entry)) {
      registerCustomProvider(models, providerId, entry);
    }
  }

  return models;
}