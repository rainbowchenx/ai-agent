import type { FastifyInstance } from "fastify";
import type { Models } from "@earendil-works/pi-ai";
import type {
  AppConfig,
  CompactSessionResponse,
  CreateSessionRequest,
  CreateSessionResponse,
  DeleteSessionResponse,
  GetSessionResponse,
  ListSessionsResponse,
  SessionPreviewResponse,
  PatchSessionRequest,
  PatchSessionResponse,
  SessionSummary,
} from "@agent2026/shared";
import { assembleRuntime } from "../assemble/runtime.js";
import type { MemoryRecaller } from "../memory/recaller.js";
import { completeText } from "../pi/complete-text.js";
import {
  isSafeSessionId,
  type JsonlPiSessionStore,
  type PiSessionRecord,
} from "../pi/jsonl-session-store.js";
import { projectPiMessageRow } from "../pi/project-message.js";
import {
  COMPACT_NOTICE,
  compactNow,
  deleteCompactState,
} from "../pi/session-compact.js";
import type { SqliteTracePort } from "../store/sqlite-trace-port.js";
import type { RunHub } from "../ws/run-hub.js";
import { rejectIfSessionMigrationFailed } from "./session-migration-guard.js";
import type { WorkspaceTrustStore } from "../workspace/workspace-trust.js";
import { resolveSessionWorkspace } from "../workspace/resolve-session-workspace.js";
import {
  readWorkspaceText,
  searchWorkspaceFiles,
} from "../workspace/workspace-files.js";
import {
  collectSessionEvidence,
  collectSessionReport,
} from "../evidence/session-evidence.js";
import {
  deleteTaskSidecars,
  readInterrupt,
  readTaskState,
} from "../session/task-store.js";

export type SessionsRouteDeps = {
  sessionStore: JsonlPiSessionStore;
  hub: RunHub;
  tracePort: SqliteTracePort;
  memoryRecaller?: MemoryRecaller;
  migrationFailed?: boolean;
  getConfig?: () => AppConfig;
  models?: Models;
  workspaceRoot?: string;
  trust?: WorkspaceTrustStore;
  requireTrust?: boolean;
  permissionBroker?: import("../permissions/permission-broker.js").PermissionBroker;
};

export function registerSessionsRoutes(
  app: FastifyInstance,
  deps: SessionsRouteDeps,
): void {
  const {
    sessionStore,
    hub,
    tracePort,
    memoryRecaller,
    migrationFailed,
    getConfig,
    models,
    workspaceRoot,
    trust,
    requireTrust,
    permissionBroker,
  } = deps;

  app.post<{ Body: CreateSessionRequest | undefined }>(
    "/sessions",
    async (request, reply): Promise<CreateSessionResponse | undefined> => {
      if (await rejectIfSessionMigrationFailed(migrationFailed, reply)) {
        return;
      }
      const title = request.body?.title;
      let boundRoot: string | undefined;
      if (requireTrust) {
        const trusted = trust?.list()[0];
        if (trusted && (await trust?.isTrusted(trusted.path))) {
          boundRoot = trusted.path;
        }
      } else {
        boundRoot = workspaceRoot;
      }
      return sessionStore.create({
        ...(title ? { title } : {}),
        ...(boundRoot ? { workspaceRoot: boundRoot } : {}),
      });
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
      const messages = rows
        .map(projectPiMessageRow)
        .filter((row): row is NonNullable<typeof row> => row !== undefined);
      const evidence = collectSessionEvidence(messages);
      const report = collectSessionReport(messages, evidence);
      const rootDir = sessionStore.getRootDir();
      const task = await readTaskState(rootDir, session.id);
      const interrupt = await readInterrupt(rootDir, session.id);
      const latest = (await tracePort.listRunsBySession(session.id, 1))[0];
      return {
        id: session.id,
        title: session.title,
        workspaceRoot: session.workspaceRoot,
        workspaceBound: Boolean(session.workspaceRoot),
        messages,
        evidence,
        ...(report ? { report } : {}),
        ...(task ? { task } : {}),
        ...(interrupt ? { interrupt } : {}),
        ...(latest
          ? { latestRun: { runId: latest.runId, status: latest.status } }
          : {}),
      };
    },
  );

  app.get<{ Params: { id: string }; Querystring: { q?: string } }>(
    "/sessions/:id/files",
    async (request, reply) => {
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
      try {
        const root = await resolveSessionWorkspace({
          session,
          fallbackRoot: workspaceRoot ?? process.cwd(),
          requireTrust: Boolean(requireTrust),
          trust: trust ?? {
            isTrusted: async () => true,
          } as WorkspaceTrustStore,
        });
        const listed = await searchWorkspaceFiles(root, {
          query: request.query.q,
        });
        return { files: listed.files };
      } catch (error) {
        await reply.code(400).send({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  app.get<{ Params: { id: string }; Querystring: { sourceId?: string } }>(
    "/sessions/:id/preview",
    async (request, reply): Promise<SessionPreviewResponse | undefined> => {
      if (await rejectIfSessionMigrationFailed(migrationFailed, reply)) {
        return;
      }
      if (!isSafeSessionId(request.params.id)) {
        await reply.code(400).send({ error: "invalid_session_id" });
        return;
      }
      const sourceId = request.query.sourceId?.trim();
      if (!sourceId) {
        await reply.code(400).send({ error: "invalid_source_id" });
        return;
      }
      const session = await sessionStore.get(request.params.id);
      if (!session) {
        await reply.code(404).send({ error: "not_found" });
        return;
      }
      const rows = await sessionStore.getMessageRows(session.id);
      const messages = rows
        .map(projectPiMessageRow)
        .filter((row): row is NonNullable<typeof row> => row !== undefined);
      const evidence = collectSessionEvidence(messages).find(
        (item) => item.sourceId === sourceId,
      );
      if (!evidence) {
        await reply.code(404).send({ error: "evidence_not_found" });
        return;
      }
      try {
        const root = await resolveSessionWorkspace({
          session,
          fallbackRoot: workspaceRoot ?? process.cwd(),
          requireTrust: Boolean(requireTrust),
          trust: trust ?? {
            isTrusted: async () => true,
          } as WorkspaceTrustStore,
        });
        const current = await readWorkspaceText(root, {
          path: evidence.path,
          startLine: evidence.startLine,
          endLine: evidence.endLine,
          maxFileBytes: getConfig?.().resources.maxFileBytes,
        });
        return {
          sourceId,
          path: evidence.path,
          startLine: current.startLine,
          endLine: current.endLine,
          excerpt: current.excerpt,
          stale: current.version !== evidence.version,
          version: current.version,
        };
      } catch (error) {
        await reply.code(400).send({
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  app.post<{ Params: { id: string }; Body: { path?: string } }>(
    "/sessions/:id/workspace",
    async (request, reply) => {
      if (await rejectIfSessionMigrationFailed(migrationFailed, reply)) {
        return;
      }
      if (!isSafeSessionId(request.params.id)) {
        await reply.code(400).send({ error: "invalid_session_id" });
        return;
      }
      const path = request.body?.path?.trim();
      if (!path) {
        await reply.code(400).send({ error: "invalid_path" });
        return;
      }
      const existing = await sessionStore.get(request.params.id);
      if (!existing) {
        await reply.code(404).send({ error: "not_found" });
        return;
      }
      try {
        const trusted = trust ? await trust.trust(path) : { path };
        const updated = await sessionStore.bindWorkspace(
          request.params.id,
          trusted.path,
        );
        permissionBroker?.clearSession(request.params.id);
        return toSessionSummary(updated);
      } catch (error) {
        await reply.code(400).send({
          error: error instanceof Error ? error.message : String(error),
        });
      }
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
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        await reply.code(400).send({ error: "invalid_title" });
        return;
      }
      const hasTitle = typeof body.title === "string";
      const hasPinned = typeof body.pinned === "boolean";
      const hasArchived = typeof body.archived === "boolean";
      if (!hasTitle && !hasPinned && !hasArchived) {
        await reply.code(400).send({ error: "invalid_title" });
        return;
      }
      const existing = await sessionStore.get(request.params.id);
      if (!existing) {
        await reply.code(404).send({ error: "not_found" });
        return;
      }
      try {
        let updated = existing;
        if (hasTitle) {
          const trimmed = body.title!.trim();
          updated = await sessionStore.updateTitle(
            request.params.id,
            trimmed === "" ? undefined : trimmed,
          );
        }
        if (hasPinned || hasArchived) {
          updated = await sessionStore.updateFlags(request.params.id, {
            ...(hasPinned ? { pinned: body.pinned } : {}),
            ...(hasArchived ? { archived: body.archived } : {}),
          });
        }
        return toSessionSummary(updated);
      } catch (error) {
        request.log.error(error);
        await reply.code(500).send({ error: "session_update_failed" });
        return;
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    "/sessions/:id/compact",
    async (request, reply): Promise<CompactSessionResponse | undefined> => {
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
      if (!getConfig || !models || !workspaceRoot) {
        await reply.code(500).send({ error: "compact_unavailable" });
        return;
      }
      try {
        const runtime = assembleRuntime({
          config: getConfig(),
          workspaceRoot,
          models,
        });
        const rows = await sessionStore.getMessageRows(request.params.id);
        const result = await compactNow({
          rootDir: sessionStore.getRootDir(),
          sessionId: request.params.id,
          rows,
          summarize: (text) =>
            completeText({
              models,
              modelRef: runtime.modelRef,
              system:
                "你在压缩较早对话。保留未完成事项、关键结论和用户约束。只输出摘要正文。",
              user: text,
            }),
        });
        if (!result.compacted) {
          return { compacted: false };
        }
        return { compacted: true, message: COMPACT_NOTICE };
      } catch (error) {
        request.log.error(error);
        await reply.code(500).send({ error: "compact_failed" });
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
        await deleteTaskSidecars(sessionStore.getRootDir(), request.params.id);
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
    ...(session.workspaceRoot ? { workspaceRoot: session.workspaceRoot } : {}),
    workspaceBound: Boolean(session.workspaceRoot),
    ...(session.pinned ? { pinned: true } : {}),
    ...(session.archived ? { archived: true } : {}),
  };
}
