import type { FastifyInstance } from "fastify";
import type {
  ListMcpStatusResponse,
  McpServerStatusView,
  RefreshMcpResponse,
} from "@agent2026/shared";
import type { McpSupervisor } from "../mcp/supervisor.js";
import { OPENVIKING_SERVER_NAME } from "../openviking/constants.js";
import type { GeneralMcpSupervisor } from "../pi/general-mcp-supervisor.js";

export type McpRouteDeps = {
  generalMcp: GeneralMcpSupervisor;
  mcp: McpSupervisor;
};

function mergedMcpStatus(
  generalMcp: GeneralMcpSupervisor,
  mcp: McpSupervisor,
): McpServerStatusView[] {
  const general = generalMcp
    .getStatus()
    .filter((entry) => entry.name !== OPENVIKING_SERVER_NAME);
  const ov = mcp
    .getStatus()
    .find((entry) => entry.name === OPENVIKING_SERVER_NAME);
  const merged = ov ? [...general, ov] : general;
  return merged.sort((a, b) => a.name.localeCompare(b.name));
}

export function registerMcpRoutes(
  app: FastifyInstance,
  deps: McpRouteDeps,
): void {
  app.get("/mcp/status", async (): Promise<ListMcpStatusResponse> => {
    return mergedMcpStatus(deps.generalMcp, deps.mcp);
  });

  app.post<{ Params: { serverName: string } }>(
    "/mcp/:serverName/refresh",
    async (request, reply): Promise<RefreshMcpResponse | undefined> => {
      const { serverName } = request.params;
      const supervisor =
        serverName === OPENVIKING_SERVER_NAME ? deps.mcp : deps.generalMcp;
      try {
        await supervisor.refreshTools(serverName);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "refresh failed";
        return reply.code(400).send({ error: "refresh_failed", message });
      }
      const status = mergedMcpStatus(deps.generalMcp, deps.mcp).find(
        (entry) => entry.name === serverName,
      );
      if (!status) {
        return reply.code(404).send({ error: "not_found" });
      }
      return { ok: true, status };
    },
  );
}
