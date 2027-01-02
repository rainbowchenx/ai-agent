import type { FastifyInstance } from "fastify";
import type {
  InstallPackageRequest,
  ListCatalogResponse,
  ListInstalledPackagesResponse,
  ListPromptsResponse,
  ListSkillsResponse,
} from "@agent2026/shared";
import type { PackageStore } from "../packages/store.js";

export type PackageRouteDeps = {
  store: PackageStore;
};

export function registerPackageRoutes(
  app: FastifyInstance,
  deps: PackageRouteDeps,
): void {
  app.get<{
    Querystring: { q?: string; type?: string; page?: string };
  }>("/packages/catalog", async (request, reply): Promise<ListCatalogResponse | undefined> => {
    try {
      return await deps.store.getCatalog({
        q: request.query.q,
        type: request.query.type,
        page: request.query.page ? Number(request.query.page) : 1,
      });
    } catch (error) {
      return sendError(reply, error);
    }
  });

  app.get("/packages/installed", async (): Promise<ListInstalledPackagesResponse> => ({
    packages: deps.store.listInstalled(),
  }));

  app.get("/skills", async (): Promise<ListSkillsResponse> => ({
    skills: deps.store.listEnabledSkills(),
  }));

  app.get("/prompts", async (): Promise<ListPromptsResponse> => ({
    prompts: deps.store.listEnabledPrompts(),
  }));

  app.post<{ Body: InstallPackageRequest }>(
    "/packages/install",
    async (request, reply) => {
      try {
        return await deps.store.install(String(request.body?.name ?? ""));
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.post<{ Body: InstallPackageRequest }>(
    "/packages/update",
    async (request, reply) => {
      try {
        return await deps.store.update(String(request.body?.name ?? ""));
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.post<{ Body: InstallPackageRequest }>(
    "/packages/enable",
    async (request, reply) => {
      try {
        return await deps.store.setEnabled(String(request.body?.name ?? ""), true);
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.post<{ Body: InstallPackageRequest }>(
    "/packages/disable",
    async (request, reply) => {
      try {
        return await deps.store.setEnabled(String(request.body?.name ?? ""), false);
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.post<{ Body: InstallPackageRequest }>(
    "/packages/uninstall",
    async (request, reply) => {
      try {
        await deps.store.uninstall(String(request.body?.name ?? ""));
        return { ok: true };
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );
}

function sendError(
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  error: unknown,
): undefined {
  const status =
    typeof error === "object" &&
    error &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
      ? error.statusCode
      : 500;
  const message = error instanceof Error ? error.message : String(error);
  reply.code(status).send({ error: message });
  return undefined;
}
