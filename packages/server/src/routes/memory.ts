import type { FastifyInstance, FastifyReply } from "fastify";
import type { DistillStatusView } from "@agent2026/shared";
import type { MemoryBrowser } from "../memory/browse-openviking.js";
import type { MemoryConsolidator } from "../memory/consolidator.js";
import type { MemoryRecaller } from "../memory/recaller.js";
import {
  isSafeSessionId,
  type JsonlPiSessionStore,
} from "../pi/jsonl-session-store.js";
import { piMessageContent } from "../pi/project-message.js";
import { rejectIfSessionMigrationFailed } from "./session-migration-guard.js";

export type MemoryRouteDeps = {
  memory: MemoryConsolidator;
  memoryRecaller?: MemoryRecaller;
  memoryBrowser?: MemoryBrowser;
  sessionStore?: JsonlPiSessionStore;
  migrationFailed?: boolean;
};

type BrowseFail = { ok: false; status: number; reason: string };
type BrowseOkView<T> = { ok: true; view: T };
type BrowseOkUri = { ok: true; uri: string };

async function sendBrowse<T>(
  reply: FastifyReply,
  result: BrowseOkView<T> | BrowseOkUri | BrowseFail,
): Promise<T | { ok: true; uri: string } | undefined> {
  if (!result.ok) {
    await reply.code(result.status).send({ ok: false, reason: result.reason });
    return;
  }
  if ("view" in result) return result.view;
  return { ok: true as const, uri: result.uri };
}

export function registerMemoryRoutes(
  app: FastifyInstance,
  deps: MemoryRouteDeps,
): void {
  app.get("/memory/distill/status", async (): Promise<DistillStatusView> => {
    return deps.memory.getLastResult();
  });

  app.get("/memory/tree", async (request, reply) => {
    if (!deps.memoryBrowser) {
      return reply.code(503).send({ ok: false, reason: "browser_unavailable" });
    }
    const uri = (request.query as { uri?: string }).uri;
    return sendBrowse(reply, await deps.memoryBrowser.listTree(uri));
  });

  app.get("/memory/item", async (request, reply) => {
    if (!deps.memoryBrowser) {
      return reply.code(503).send({ ok: false, reason: "browser_unavailable" });
    }
    const uri = (request.query as { uri?: string }).uri;
    if (!uri?.trim()) {
      return reply.code(400).send({ ok: false, reason: "missing_uri" });
    }
    return sendBrowse(reply, await deps.memoryBrowser.readItem(uri));
  });

  app.post("/memory/search", async (request, reply) => {
    if (!deps.memoryBrowser) {
      return reply.code(503).send({ ok: false, reason: "browser_unavailable" });
    }
    const body = (request.body ?? {}) as { query?: string; limit?: number };
    return sendBrowse(
      reply,
      await deps.memoryBrowser.search(body.query ?? "", body.limit),
    );
  });

  app.delete("/memory/item", async (request, reply) => {
    if (!deps.memoryBrowser) {
      return reply.code(503).send({ ok: false, reason: "browser_unavailable" });
    }
    const uri = (request.body as { uri?: string } | undefined)?.uri;
    if (!uri?.trim()) {
      return reply.code(400).send({ ok: false, reason: "missing_uri" });
    }
    return sendBrowse(reply, await deps.memoryBrowser.forget(uri));
  });

  app.post<{
    Params: { sessionId: string };
    Body: { query?: string } | undefined;
  }>("/sessions/:sessionId/memory/refresh", async (request, reply) => {
    if (
      await rejectIfSessionMigrationFailed(deps.migrationFailed, reply)
    ) {
      return;
    }
    if (!deps.memoryRecaller || !deps.sessionStore) {
      await reply.code(503).send({ ok: false, reason: "recall_unavailable" });
      return;
    }

    if (!isSafeSessionId(request.params.sessionId)) {
      await reply.code(400).send({ ok: false, reason: "invalid_session_id" });
      return;
    }
    const session = await deps.sessionStore.get(request.params.sessionId);
    if (!session) {
      await reply.code(404).send({ ok: false, reason: "not_found" });
      return;
    }

    let query = request.body?.query?.trim() ?? "";
    if (!query) {
      const messages = await deps.sessionStore.getMessages(session.id);
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const m = messages[i];
        if (m?.role === "user") {
          const text = piMessageContent(m).trim();
          if (text) {
            query = text;
            break;
          }
        }
      }
    }
    if (!query) {
      await reply.code(400).send({ ok: false, reason: "missing_query" });
      return;
    }

    const entry = await deps.memoryRecaller.refresh({
      sessionId: session.id,
      query,
    });
    const cached = deps.memoryRecaller.getCache(session.id);
    if (!cached) {
      await reply.code(409).send({
        ok: false,
        reason: "gate_closed",
        hitCount: 0,
        source: entry.source,
      });
      return;
    }

    return {
      ok: true as const,
      hitCount: cached.hitCount,
      source: cached.source,
      cached: true as const,
    };
  });
}
