import type { FastifyInstance } from "fastify";
import type { Models } from "@earendil-works/pi-ai";
import type { AppConfig, ListModelsResponse } from "@agent2026/shared";
import { listModelCapabilities } from "../pi/model-capabilities.js";

export type ModelsRouteDeps = {
  getConfig: () => AppConfig;
  models: Models;
};

export function registerModelsRoutes(
  app: FastifyInstance,
  deps: ModelsRouteDeps,
): void {
  app.get("/models", async (): Promise<ListModelsResponse> => ({
    models: listModelCapabilities({
      config: deps.getConfig(),
      models: deps.models,
    }),
  }));
}
