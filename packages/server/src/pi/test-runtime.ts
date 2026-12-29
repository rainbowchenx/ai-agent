import { join } from "node:path";
import {
  createModels,
  fauxProvider,
  type MutableModels,
} from "@earendil-works/pi-ai";

/** Temp Pi paths so tests never touch `~/.agent2026`. */
export function piTestPaths(dir: string): {
  piSessionsDir: string;
  piAuthPath: string;
  piModelsPath: string;
  packagesRoot: string;
} {
  return {
    piSessionsDir: join(dir, "pi-sessions"),
    piAuthPath: join(dir, "pi", "auth.json"),
    piModelsPath: join(dir, "pi", "models.json"),
    packagesRoot: join(dir, "packages"),
  };
}

/**
 * Faux Models registered as `openai/gpt-4.1` so default app config model refs resolve.
 */
export function createFauxAppModels(options?: {
  tokensPerSecond?: number;
  reasoning?: boolean;
  contextWindow?: number;
}): {
  faux: ReturnType<typeof fauxProvider>;
  models: MutableModels;
  modelRef: string;
} {
  const faux = fauxProvider({
    provider: "openai",
    models: [
      {
        id: "gpt-4.1",
        reasoning: options?.reasoning ?? false,
        ...(options?.contextWindow !== undefined
          ? { contextWindow: options.contextWindow }
          : {}),
      },
    ],
    ...(options?.tokensPerSecond !== undefined
      ? { tokensPerSecond: options.tokensPerSecond }
      : {}),
  });
  const models = createModels();
  models.setProvider(faux.provider);
  const model = faux.getModel();
  return {
    faux,
    models,
    modelRef: `${model.provider}/${model.id}`,
  };
}