import {
  getSupportedThinkingLevels,
  type Model,
} from "@earendil-works/pi-ai";
import type {
  AppConfig,
  ModelCapability,
  ModelInputModality,
  ThinkingLevel,
} from "@agent2026/shared";
import { parseModelRef } from "./complete-text.js";

const INPUT_MODALITIES = new Set<ModelInputModality>(["text", "image"]);

export function projectModelCapability(
  ref: string,
  model: Model<any>,
): ModelCapability {
  const input = model.input.filter((item): item is ModelInputModality =>
    INPUT_MODALITIES.has(item as ModelInputModality),
  );
  return {
    ref,
    reasoning: model.reasoning === true,
    input: input.length > 0 ? input : ["text"],
    thinkingLevels: getSupportedThinkingLevels(model) as ThinkingLevel[],
    contextWindow: model.contextWindow,
  };
}

export function listConfiguredModelRefs(config: AppConfig): string[] {
  return Object.entries(config.providers.entries).flatMap(([providerId, entry]) =>
    (entry.models ?? []).map((id) => `${providerId}/${id}`),
  );
}

export function listModelCapabilities(input: {
  config: AppConfig;
  models: { getModel: (provider: string, id: string) => Model<any> | undefined };
}): ModelCapability[] {
  const capabilities: ModelCapability[] = [];
  for (const ref of listConfiguredModelRefs(input.config)) {
    const { provider, id } = parseModelRef(ref);
    const model = input.models.getModel(provider, id);
    if (!model) {
      continue;
    }
    capabilities.push(projectModelCapability(ref, model));
  }
  return capabilities;
}

export function modelSupportsThinkingLevel(
  model: Model<any>,
  level: ThinkingLevel,
): boolean {
  return getSupportedThinkingLevels(model).includes(level);
}
