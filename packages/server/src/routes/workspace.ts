import type { FastifyInstance } from "fastify";
import type { WorkspaceTrustStore } from "../workspace/workspace-trust.js";

export type WorkspaceView = {
  requireTrust: boolean;
  defaultPath: string;
  trusted: Array<{ path: string; realPath: string; trustedAt: string }>;
};

export function registerWorkspaceRoutes(
  app: FastifyInstance,
  deps: {
    trust: WorkspaceTrustStore;
    defaultPath: string;
    requireTrust: boolean;
  },
): void {
  app.get("/workspace", async (): Promise<WorkspaceView> => {
    return {
      requireTrust: deps.requireTrust,
      defaultPath: deps.defaultPath,
      trusted: deps.trust.list(),
    };
  });

  app.post<{ Body: { path?: string } }>("/workspace/trust", async (request, reply) => {
    const path = request.body?.path?.trim();
    if (!path) {
      await reply.code(400).send({ error: "invalid_path" });
      return;
    }
    try {
      return await deps.trust.trust(path);
    } catch (err) {
      await reply.code(400).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/workspace/unbind", async () => {
    deps.trust.unbind();
    return { ok: true };
  });
}
