import type { ModelCapability } from "@agent2026/shared";

export function findModelCapability(
  models: readonly ModelCapability[],
  ref: string | undefined,
): ModelCapability | undefined {
  if (!ref) {
    return undefined;
  }
  return models.find((item) => item.ref === ref);
}

export function modelSupportsImages(
  capability: ModelCapability | undefined,
): boolean {
  if (!capability) {
    return true;
  }
  return capability.input.includes("image");
}

export function formatContextWindow(contextWindow: number): string {
  if (contextWindow >= 1000 && contextWindow % 1000 === 0) {
    return `${contextWindow / 1000}k`;
  }
  return String(contextWindow);
}
