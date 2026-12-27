import type { FastifyInstance } from "fastify";
import type {
  CreateSessionRequest,
  CreateSessionResponse,
  DeleteSessionResponse,
  GetSessionResponse,
  ListSessionsResponse,
  PatchSessionRequest,
  PatchSessionResponse,
  SessionSummary,
} from "@agent2026/shared";
import type { MemoryRecaller } from "../memory/recaller.js";
import {
  isSafeSessionId,
  type JsonlPiSessionStore,
  type PiSessionRecord,
} from "../pi/jsonl-session-store.js";
import { projectPiMessageRow } from "../pi/project-message.js";
import { deleteCompactState } from "../pi/session-compact.js";
import type { SqliteTracePort } from "../store/sqlite-trace-port.js";
import type { RunHub } from "../ws/run-hub.js";
import { rejectIfSessionMigrationFailed } from "./session-migration-guard.js";

export type SessionsRouteDeps = {
  sessionStore: JsonlPiSessionStore;
  hub: RunHub;
  tracePort: SqliteTracePort;
  memoryRecaller?: MemoryRecaller;
  migrationFailed?: boolean;
};

export function registerSessionsRoutes(
  app: FastifyInstance,
  deps: SessionsRouteDeps,
): void {
  const { sessionStore, hub, tracePort, memoryRecaller, migrationFailed } =
    deps;

  app.post<{ Body: CreateSessionRequest | undefined }>(
    "/sessions",
    async (request, reply): Promise<CreateSessionResponse | undefined> => {
      if (await rejectIfSessionMigrationFailed(migrationFailed, reply)) {
        return;
      }
      const title = request.body?.title;
      return sessionStore.create(title ? { title } : undefined);
    },
  );

  app.get("/sessions", async (_request, reply): Promise<ListSessionsResponse | undefined> => {
    if (await rejectIfSessionMigrationFailed(migrationFailed, reply)) {
      return;
    }
    const sessions = await sessionStore.list();
    return sessions.map(toSessionSummary);
  });

  app.get<{ Params: { id: string } }>(
    "/sessions/:id",
    async (request, reply): Promise<GetSessionResponse | undefined> => {
      if (await rejectIfSessionMigrationFailed(migrationFailed, reply)) {
        return;
      }
      if (!isSafeSessionId(request.params.id)) {
        await reply.code(400).send({ error: "invalid_session_id" });
        return;
      }
      const session = await sessionStore.get(request.params.id);
      if (!session) {
        await reply.code(404).send({ error: "not_found" });
        return;
      }
      const rows = await sessionStore.getMessageRows(session.id);
      return {
        id: session.id,
        title: session.title,
        messages: rows
          .map(projectPiMessageRow)
          .filter((row): row is NonNullable<typeof row> => row !== undefined),
      };
    },
  );

  app.patch<{ Params: { id: string }; Body: PatchSessionRequest | undefined }>(
    "/sessions/:id",
    async (request, reply): Promise<PatchSessionResponse | undefined> => {
      if (await rejectIfSessionMigrationFailed(migrationFailed, reply)) {
        return;
      }
      if (!isSafeSessionId(request.params.id)) {
        await reply.code(400).send({ error: "invalid_session_id" });
        return;
      }
      const body = request.body;
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        typeof body.title !== "string"
      ) {
        await reply.code(400).send({ error: "invalid_title" });
        return;
      }
      const existing = await sessionStore.get(request.params.id);
      if (!existing) {
        await reply.code(404).send({ error: "not_found" });
        return;
      }
      const trimmed = body.title.trim();
      try {
        const updated = await sessionStore.updateTitle(
          request.params.id,
          trimmed === "" ? undefined : trimmed,
        );
        return toSessionSummary(updated);
      } catch (error) {
        request.log.error(error);
        await reply.code(500).send({ error: "session_update_failed" });
        return;
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/sessions/:id",
    async (request, reply): Promise<DeleteSessionResponse | undefined> => {
      if (await rejectIfSessionMigrationFailed(migrationFailed, reply)) {
        return;
      }
      if (!isSafeSessionId(request.params.id)) {
        await reply.code(400).send({ error: "invalid_session_id" });
        return;
      }
      const existing = await sessionStore.get(request.params.id);
      if (!existing) {
        await reply.code(404).send({ error: "not_found" });
        return;
      }
      if (hub.findLiveRunBySession(request.params.id)) {
        await reply.code(409).send({ error: "session_busy" });
        return;
      }
      try {
        const removed = await sessionStore.delete(request.params.id);
        if (!removed) {
          await reply.code(404).send({ error: "not_found" });
          return;
        }
        await tracePort.deleteBySessionId(request.params.id);
        await deleteCompactState(sessionStore.getRootDir(), request.params.id);
        memoryRecaller?.clearSession(request.params.id);
        return { ok: true };
      } catch (error) {
        request.log.error(error);
        await reply.code(500).send({ error: "session_delete_failed" });
        return;
      }
    },
  );
}

function toSessionSummary(session: PiSessionRecord): SessionSummary {
  return {
    id: session.id,
    ...(session.title ? { title: session.title } : {}),
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
  };
}
