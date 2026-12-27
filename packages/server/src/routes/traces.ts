import type { FastifyInstance } from "fastify";
import type {
  GetRunTraceResponse,
  ListSessionRunsResponse,
} from "@agent2026/shared";
import {
  isSafeSessionId,
  type JsonlPiSessionStore,
} from "../pi/jsonl-session-store.js";
import { redactSecrets } from "../privacy/redact.js";
import type { SqliteTracePort } from "../store/sqlite-trace-port.js";
import { rejectIfSessionMigrationFailed } from "./session-migration-guard.js";

export type TraceRouteDeps = {
  sessionStore: JsonlPiSessionStore;
  tracePort: SqliteTracePort;
  migrationFailed?: boolean;
};

export function registerTraceRoutes(
  app: FastifyInstance,
  deps: TraceRouteDeps,
): void {
  app.get<{
    Params: { sessionId: string };
    Querystring: { limit?: string };
  }>("/sessions/:sessionId/runs", async (request, reply): Promise<
    ListSessionRunsResponse | undefined
  > => {
    if (
      await rejectIfSessionMigrationFailed(deps.migrationFailed, reply)
    ) {
      return;
    }
    if (!isSafeSessionId(request.params.sessionId)) {
      await reply.code(400).send({ error: "invalid_session_id" });
      return;
    }
    const session = await deps.sessionStore.get(request.params.sessionId);
    if (!session) {
      await reply.code(404).send({ error: "not_found" });
      return;
    }
    const rawLimit = request.query.limit;
    const parsed =
      rawLimit === undefined ? 20 : Number.parseInt(rawLimit, 10);
    const limit =
      Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 100) : 20;
    const runs = await deps.tracePort.listRunsBySession(
      request.params.sessionId,
      limit,
    );
    return { runs };
  });

  app.get<{ Params: { runId: string } }>(
    "/runs/:runId/trace",
    async (request, reply): Promise<GetRunTraceResponse | undefined> => {
      const full = await deps.tracePort.getByRunId(request.params.runId);
      if (!full) {
        await reply.code(404).send({ error: "not_found" });
        return;
      }
      return {
        runId: full.trace.runId,
        traceId: full.trace.traceId,
        status: full.trace.status,
        createdAt: full.trace.createdAt,
        endedAt: full.trace.endedAt,
        spans: full.spans.map((span) => ({
          ...span,
          ...(span.summary ? { summary: redactSecrets(span.summary) } : {}),
        })),
      };
    },
  );
}
