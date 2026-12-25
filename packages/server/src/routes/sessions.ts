import type { FastifyInstance } from "fastify";
import type {
  CreateSessionRequest,
  CreateSessionResponse,
  GetSessionResponse,
  ListSessionsResponse,
  SessionSummary,
} from "@agent2026/shared";
import type {
  JsonlPiSessionStore,
  PiSessionRecord,
} from "../pi/jsonl-session-store.js";
import { projectPiMessageRow } from "../pi/project-message.js";

export type SessionsRouteDeps = {
  sessionStore: JsonlPiSessionStore;
  migrationFailed?: boolean;
};

export function registerSessionsRoutes(
  app: FastifyInstance,
  deps: SessionsRouteDeps,
): void {
  const { sessionStore } = deps;

  async function rejectIfMigrationFailed(
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  ): Promise<boolean> {
    if (!deps.migrationFailed) {
      return false;
    }
    await reply.code(503).send({ error: "session_migration_failed" });
    return true;
  }

  app.post<{ Body: CreateSessionRequest | undefined }>(
    "/sessions",
    async (request, reply): Promise<CreateSessionResponse | undefined> => {
      if (await rejectIfMigrationFailed(reply)) {
        return;
      }
      const title = request.body?.title;
      return sessionStore.create(title ? { title } : undefined);
    },
  );

  app.get("/sessions", async (_request, reply): Promise<ListSessionsResponse | undefined> => {
    if (await rejectIfMigrationFailed(reply)) {
      return;
    }
    const sessions = await sessionStore.list();
    return sessions.map(toSessionSummary);
  });

  app.get<{ Params: { id: string } }>(
    "/sessions/:id",
    async (request, reply): Promise<GetSessionResponse | undefined> => {
      if (await rejectIfMigrationFailed(reply)) {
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
}

function toSessionSummary(session: PiSessionRecord): SessionSummary {
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
  };
}
