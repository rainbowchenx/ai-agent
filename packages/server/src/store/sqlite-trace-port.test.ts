import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqlite } from "../db/sqlite.js";
import { SqliteTracePort } from "./sqlite-trace-port.js";

describe("SqliteTracePort.deleteBySessionId", () => {
  let dir = "";
  let db: ReturnType<typeof openSqlite> | undefined;
  afterEach(async () => {
    db?.close();
    db = undefined;
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("removes traces and spans for one session and leaves others", async () => {
    dir = await mkdtemp(join(tmpdir(), "trace-del-"));
    db = openSqlite(join(dir, "data.sqlite"));
    const port = new SqliteTracePort(db);
    const keep = await port.startTrace({
      runId: "run-keep",
      sessionId: "sess-keep",
    });
    const drop = await port.startTrace({
      runId: "run-drop",
      sessionId: "sess-drop",
    });
    await port.startSpan({
      traceId: drop.traceId,
      name: "generation",
      kind: "generation",
    });

    await port.deleteBySessionId("sess-drop");

    expect(await port.listRunsBySession("sess-drop", 20)).toEqual([]);
    expect(await port.getByRunId("run-drop")).toBeNull();
    expect(
      (await port.listRunsBySession("sess-keep", 20)).map((run) => run.runId),
    ).toEqual(["run-keep"]);
    expect(keep.traceId).toEqual(expect.any(String));
  });

  it("projects generation usage from span metadata", async () => {
    dir = await mkdtemp(join(tmpdir(), "trace-usage-"));
    db = openSqlite(join(dir, "data.sqlite"));
    const port = new SqliteTracePort(db);
    const { traceId } = await port.startTrace({
      runId: "run-usage",
      sessionId: "sess-usage",
    });
    const { spanId } = await port.startSpan({
      traceId,
      name: "generation",
      kind: "generation",
    });
    await port.endSpan({
      spanId,
      status: "ok",
      metadata: {
        usage: {
          input: 3,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 4,
        },
      },
    });
    const full = await port.getByRunId("run-usage");
    expect(full?.spans[0]?.usage).toEqual({
      input: 3,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 4,
    });
  });
});
