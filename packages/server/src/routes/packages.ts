import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { FastifyInstance } from "fastify";
import type {
  CatalogPackage,
  InstallPackageRequest,
  ListCatalogResponse,
  ListCommandsResponse,
  ListInstalledPackagesResponse,
  ListPromptsResponse,
  ListSkillsResponse,
  ListPackageConfirmsResponse,
  AnswerPackageConfirmRequest,
  RunPackageCommandRequest,
  RunPackageCommandResponse,
} from "@agent2026/shared";
import type { PackageConfirmBroker } from "../packages/confirm-broker.js";
import type { PackageStore } from "../packages/store.js";

export type PackageRouteDeps = {
  store: PackageStore;
  confirms?: PackageConfirmBroker;
  appendSessionMessages?: (
    sessionId: string,
    messages: AgentMessage[],
  ) => Promise<unknown>;
};

export function registerPackageRoutes(
  app: FastifyInstance,
  deps: PackageRouteDeps,
): void {
  app.get<{
    Querystring: { q?: string; type?: string; page?: string; installable?: string };
  }>("/packages/catalog", async (request, reply): Promise<ListCatalogResponse | undefined> => {
    try {
      return await deps.store.getCatalog({
        q: request.query.q,
        type: request.query.type,
        page: request.query.page ? Number(request.query.page) : 1,
        installable:
          request.query.installable === "1" || request.query.installable === "true",
      });
    } catch (error) {
      return sendError(reply, error);
    }
  });

  app.get<{ Querystring: { name?: string } }>(
    "/packages/detail",
    async (request, reply): Promise<CatalogPackage | undefined> => {
      try {
        return await deps.store.getCatalogPackage(String(request.query.name ?? ""));
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

  app.get("/packages/installed", async (): Promise<ListInstalledPackagesResponse> => ({
    packages: deps.store.listInstalled(),
  }));

  app.get("/skills", async (): Promise<ListSkillsResponse> => ({
    skills: deps.store.listEnabledSkills(),
  }));

  app.get("/prompts", async (): Promise<ListPromptsResponse> => ({
    prompts: deps.store.listEnabledPrompts(),
  }));

  app.get("/commands", async (): Promise<ListCommandsResponse> => ({
    commands: deps.store.listEnabledCommands(),
  }));

  app.get<{ Querystring: { sessionId?: string } }>(
    "/packages/confirms",
    async (request): Promise<ListPackageConfirmsResponse> => ({
      confirms: deps.confirms?.list(String(request.query.sessionId ?? "")) ?? [],
    }),
  );

  app.post<{ Body: AnswerPackageConfirmRequest }>(
    "/packages/confirms",
    async (request, reply) => {
      const ok = deps.confirms?.respond({
        requestId: String(request.body?.requestId ?? ""),
        allow: Boolean(request.body?.allow),
      });
      if (!ok) {
        reply.code(404).send({ error: "未找到待确认项" });
        return;
      }
      return { ok: true };
    },
  );

  app.post<{ Body: RunPackageCommandRequest }>(
    "/packages/commands",
    async (request, reply) => {
      try {
        const result = await deps.store.runCommand(
          String(request.body?.name ?? ""),
          String(request.body?.args ?? ""),
          request.body?.sessionId,
        );
        const sessionId = request.body?.sessionId?.trim();
        if (sessionId && deps.appendSessionMessages) {
          const content = [result.text, ...result.notices]
            .filter((item) => item.trim().length > 0)
            .join("\n");
          if (content) {
            await deps.appendSessionMessages(sessionId, [
              {
                role: "assistant",
                content: [{ type: "text", text: content }],
              } as AgentMessage,
            ]);
          }
        }
        return result satisfies RunPackageCommandResponse;
      } catch (error) {
        return sendError(reply, error);
      }
    },
  );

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
