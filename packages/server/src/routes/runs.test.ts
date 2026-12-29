import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type {
  AppConfig,
  CompactSessionResponse,
  CreateSessionResponse,
  GetRunTraceResponse,
  GetSessionResponse,
  ListSessionRunsResponse,
  RunEvent,
  StopRunResponse,
  WsClientMessage,
} from "@agent2026/shared";
import { createApp } from "../app.js";
import { JsonlPiSessionStore } from "../pi/jsonl-session-store.js";
import { createFauxAppModels, piTestPaths } from "../pi/test-runtime.js";

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error("aborted");
      err.name = "AbortError";
      reject(err);
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        const err = new Error("aborted");
        err.name = "AbortError";
        reject(err);
      },
      { once: true },
    );
  });
}

async function collectUntilEnd(
  ws: { on: (event: string, listener: (data: Buffer) => void) => void },
  timeoutMs = 3000,
): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out waiting for run_end: ${JSON.stringify(events)}`)),
      timeoutMs,
    );
    ws.on("message", (data) => {
      const event = JSON.parse(data.toString()) as RunEvent;
      events.push(event);
      if (event.type === "run_end") {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return events;
}

describe("WebSocket run + stop", () => {
  let dir = "";
  let app: Awaited<ReturnType<typeof createApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  async function appWithFaux(
    setup: (runtime: ReturnType<typeof createFauxAppModels>) => void,
    options?: { reasoning?: boolean; contextWindow?: number },
  ) {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runs-"));
    const runtime = createFauxAppModels(options);
    setup(runtime);
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      piModels: runtime.models,
      ...piTestPaths(dir),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });
    await app.ready();
    return app;
  }

  it("streams mock model deltas over /ws and persists user + assistant", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("hello")]);
    });

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "ws run" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    const request: WsClientMessage = {
      type: "run",
      sessionId,
      content: "say hello",
    };
    ws.send(JSON.stringify(request));
    const events = await pending;
    ws.terminate();

    expect(events[0]).toMatchObject({
      type: "run_start",
      sessionId,
    });
    expect(events[0]?.type === "run_start" && events[0].runId).toEqual(
      expect.any(String),
    );
    expect(events[0]?.type === "run_start" && events[0].traceId).toEqual(
      expect.any(String),
    );
    const deltas = events.filter((e) => e.type === "message_delta");
    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.map((e) => (e.type === "message_delta" ? e.delta : "")).join("")).toBe(
      "hello",
    );
    expect(events.at(-1)).toMatchObject({ type: "run_end", reason: "completed" });

    const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    const body = session.json<GetSessionResponse>();
    expect(body.messages.map((m) => ({ role: m.role, content: m.content }))).toEqual([
      { role: "user", content: "say hello" },
      { role: "assistant", content: "hello" },
    ]);
    expect(events.some((event) => event.type === "usage")).toBe(true);
    expect(body.messages[1]?.usage?.totalTokens).toEqual(expect.any(Number));

    const runId = events[0]?.type === "run_start" ? events[0].runId : "";
    const trace = await app.inject({
      method: "GET",
      url: `/runs/${runId}/trace`,
    });
    expect(
      trace.json<GetRunTraceResponse>().spans.some((span) => span.usage),
    ).toBe(true);
  });

  it("second run on the same session appends only the new turn", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage("hello-1"),
        fauxAssistantMessage("hello-2"),
      ]);
    });

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "continuation" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const firstWs = await app.injectWS("/ws");
    const firstPending = collectUntilEnd(firstWs);
    firstWs.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "first",
      } satisfies WsClientMessage),
    );
    const firstEvents = await firstPending;
    firstWs.terminate();
    expect(firstEvents.at(-1)).toMatchObject({
      type: "run_end",
      reason: "completed",
    });

    const secondWs = await app.injectWS("/ws");
    const secondPending = collectUntilEnd(secondWs);
    secondWs.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "second",
      } satisfies WsClientMessage),
    );
    const secondEvents = await secondPending;
    secondWs.terminate();
    expect(secondEvents.at(-1)).toMatchObject({
      type: "run_end",
      reason: "completed",
    });

    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const body = session.json<GetSessionResponse>();
    expect(body.messages.map((m) => ({ role: m.role, content: m.content }))).toEqual([
      { role: "user", content: "first" },
      { role: "assistant", content: "hello-1" },
      { role: "user", content: "second" },
      { role: "assistant", content: "hello-2" },
    ]);
    expect(body.messages.some((m) => m.role === "system")).toBe(false);
  });

  it("starts the next run on the same websocket immediately after run_end", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage("one"),
        fauxAssistantMessage("two"),
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "back-to-back" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const runStartCount = { value: 0 };
    ws.on("message", (data) => {
      const event = JSON.parse(data.toString()) as RunEvent;
      events.push(event);
      if (event.type === "run_start") {
        runStartCount.value += 1;
      }
      if (event.type === "run_end" && runStartCount.value === 1) {
        ws.send(
          JSON.stringify({
            type: "run",
            sessionId,
            content: "second-immediate",
          } satisfies WsClientMessage),
        );
      }
    });
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "first-immediate",
      } satisfies WsClientMessage),
    );
    await expect.poll(() => events.filter((event) => event.type === "run_end").length).toBe(2);
    expect(
      events.some(
        (event) =>
          event.type === "error" && /已有进行中的运行/.test(event.message),
      ),
    ).toBe(false);
    expect(events.filter((event) => event.type === "run_start")).toHaveLength(2);
    ws.terminate();
  });

  it("POST /runs/:runId/stop aborts the in-flight mock stream", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async (_context, options) => {
          await abortableDelay(10_000, options?.signal);
          return fauxAssistantMessage("should-not-appear");
        },
      ]);
    });

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "stop me" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const started = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no run_start")), 3000);
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        events.push(event);
        if (event.type === "run_start") {
          clearTimeout(timer);
          resolve(event.runId);
        }
      });
    });
    const ended = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no run_end: ${JSON.stringify(events)}`)),
        3000,
      );
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        if (event.type === "run_end") {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "please hang",
      } satisfies WsClientMessage),
    );

    const runId = await started;
    const stopped = await app.inject({
      method: "POST",
      url: `/runs/${runId}/stop`,
    });
    expect(stopped.statusCode).toBe(200);
    expect(stopped.json<StopRunResponse>()).toEqual({ ok: true });

    await ended;
    ws.terminate();

    expect(
      events.some((e) => e.type === "message_delta" && e.delta === "should-not-appear"),
    ).toBe(false);
    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      runId,
      reason: "stopped",
    });
  });

  it("after run_end, GET session shows paired assistant(toolCalls)+tool", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage(
          [fauxToolCall("read_file", { path: "note.txt" }, { id: "call_read_1" })],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("done reading"),
      ]);
    });
    await writeFile(join(dir, "note.txt"), "file-body", "utf8");

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "tool run" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "read note.txt",
      } satisfies WsClientMessage),
    );
    const events = await pending;
    ws.terminate();

    expect(events.some((e) => e.type === "tool_start")).toBe(true);
    expect(events.some((e) => e.type === "tool_end")).toBe(true);
    const toolEnd = events.find((e) => e.type === "tool_end");
    expect(toolEnd?.type === "tool_end" && typeof toolEnd.durationMs).toBe(
      "number",
    );
    expect(events.at(-1)).toMatchObject({ type: "run_end", reason: "completed" });

    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const body = session.json<GetSessionResponse>();
    const roles = body.messages.map((m) => m.role);
    expect(roles).toEqual(["user", "assistant", "tool", "assistant"]);

    const toolCalls = JSON.parse(body.messages[1]?.content ?? "[]") as Array<{
      id: string;
      name: string;
    }>;
    expect(toolCalls).toEqual([
      { id: "call_read_1", name: "read_file", arguments: { path: "note.txt" } },
    ]);
    expect(body.messages[2]?.content).toContain("file-body");
    expect(body.messages[2]?.durationMs).toEqual(expect.any(Number));
    expect(body.messages[2]?.toolCallId).toBe("call_read_1");
    expect(body.messages[3]?.content).toBe("done reading");

    const runs = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}/runs`,
    });
    expect(runs.statusCode).toBe(200);
    const runsBody = runs.json<ListSessionRunsResponse>();
    expect(runsBody.runs.length).toBeGreaterThanOrEqual(1);
    const runId = runsBody.runs[0]?.runId;
    expect(runId).toEqual(expect.any(String));

    const trace = await app.inject({
      method: "GET",
      url: `/runs/${runId}/trace`,
    });
    expect(trace.statusCode).toBe(200);
    const traceBody = trace.json<GetRunTraceResponse>();
    expect(traceBody.spans.some((s) => s.kind === "tool")).toBe(true);
  });

  it("GET /runs/nope/trace returns 404 for unknown runId", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("x")]);
    });
    const trace = await app.inject({
      method: "GET",
      url: "/runs/nope/trace",
    });
    expect(trace.statusCode).toBe(404);
  });

  it("GET /sessions/:sessionId/runs returns 404 for missing session", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("x")]);
    });
    const runs = await app.inject({
      method: "GET",
      url: "/sessions/missing-session/runs",
    });
    expect(runs.statusCode).toBe(404);
  });

  it("ask_all allow once: permission_response runs tool then completes", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage(
          [fauxToolCall("read_file", { path: "note.txt" }, { id: "call_read_once" })],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("allowed once"),
      ]);
    });
    await writeFile(join(dir, "note.txt"), "file-body", "utf8");
    await setAskAll(app);

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "ask once" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const pending = collectUntilEnd(ws);
    ws.on("message", (data) => {
      const event = JSON.parse(data.toString()) as RunEvent;
      events.push(event);
      if (event.type === "permission_request") {
        ws.send(
          JSON.stringify({
            type: "permission_response",
            requestId: event.requestId,
            allow: true,
          } satisfies WsClientMessage),
        );
      }
    });
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "read note",
      } satisfies WsClientMessage),
    );
    const ended = await pending;
    ws.terminate();

    expect(ended.some((e) => e.type === "permission_request")).toBe(true);
    expect(ended.some((e) => e.type === "tool_start")).toBe(true);
    expect(ended.some((e) => e.type === "tool_end" && !e.isError)).toBe(true);
    expect(ended.at(-1)).toMatchObject({ type: "run_end", reason: "completed" });
  });

  it("ask_user: user_answer continues the run without a permission card", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage(
          [
            fauxToolCall(
              "ask_user",
              { question: "选哪个方案？", options: ["A", "B"] },
              { id: "call_ask" },
            ),
          ],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("answered"),
      ]);
    });

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "ask user" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws, 5000);
    ws.on("message", (data) => {
      const event = JSON.parse(data.toString()) as RunEvent;
      if (event.type === "user_question") {
        ws.send(
          JSON.stringify({
            type: "user_answer",
            requestId: event.requestId,
            answer: "B",
          } satisfies WsClientMessage),
        );
      }
    });
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "ask me",
      } satisfies WsClientMessage),
    );
    const ended = await pending;
    ws.terminate();

    expect(ended.some((e) => e.type === "user_question")).toBe(true);
    expect(ended.some((e) => e.type === "permission_request")).toBe(false);
    expect(
      ended.some(
        (e) => e.type === "tool_end" && e.name === "ask_user" && !e.isError,
      ),
    ).toBe(true);
    expect(ended.at(-1)).toMatchObject({ type: "run_end", reason: "completed" });
  });

  it("ask_all session scope: second run skips permission_request", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage(
          [fauxToolCall("read_file", { path: "note.txt" }, { id: "call_read_1" })],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("done-1"),
        fauxAssistantMessage(
          [fauxToolCall("read_file", { path: "note.txt" }, { id: "call_read_2" })],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("done-2"),
      ]);
    });
    await writeFile(join(dir, "note.txt"), "file-body", "utf8");
    await setAskAll(app);

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "ask session" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");

    const firstEvents: RunEvent[] = [];
    const firstDone = collectUntilEnd(ws);
    const onFirst = (data: Buffer) => {
      const event = JSON.parse(data.toString()) as RunEvent;
      firstEvents.push(event);
      if (event.type === "permission_request") {
        ws.send(
          JSON.stringify({
            type: "permission_response",
            requestId: event.requestId,
            allow: true,
            scope: "session",
          } satisfies WsClientMessage),
        );
      }
    };
    ws.on("message", onFirst);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "read first",
      } satisfies WsClientMessage),
    );
    const first = await firstDone;
    expect(first.some((e) => e.type === "permission_request")).toBe(true);
    expect(first.some((e) => e.type === "tool_start")).toBe(true);
    expect(first.at(-1)).toMatchObject({ type: "run_end", reason: "completed" });

    const secondEvents: RunEvent[] = [];
    const secondDone = new Promise<RunEvent[]>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(`timed out second run: ${JSON.stringify(secondEvents)}`),
          ),
        3000,
      );
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        secondEvents.push(event);
        if (event.type === "run_end") {
          clearTimeout(timer);
          resolve(secondEvents);
        }
      });
    });
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "read second",
      } satisfies WsClientMessage),
    );
    const second = await secondDone;
    ws.terminate();

    expect(second.some((e) => e.type === "permission_request")).toBe(false);
    expect(second.some((e) => e.type === "tool_start")).toBe(true);
    expect(second.some((e) => e.type === "tool_end" && !e.isError)).toBe(true);
    expect(second.at(-1)).toMatchObject({ type: "run_end", reason: "completed" });
  });

  it("ask_all deny: Permission denied tool result, run still completes", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage(
          [fauxToolCall("read_file", { path: "note.txt" }, { id: "call_read_deny" })],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("denied then continued"),
      ]);
    });
    await writeFile(join(dir, "note.txt"), "file-body", "utf8");
    await setAskAll(app);

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "ask deny" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.on("message", (data) => {
      const event = JSON.parse(data.toString()) as RunEvent;
      if (event.type === "permission_request") {
        ws.send(
          JSON.stringify({
            type: "permission_response",
            requestId: event.requestId,
            allow: false,
          } satisfies WsClientMessage),
        );
      }
    });
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "try read",
      } satisfies WsClientMessage),
    );
    const events = await pending;
    ws.terminate();

    expect(events.some((e) => e.type === "permission_request")).toBe(true);
    expect(events.some((e) => e.type === "tool_start")).toBe(false);
    const toolEnd = events.find((e) => e.type === "tool_end");
    expect(toolEnd).toMatchObject({
      type: "tool_end",
      isError: true,
    });
    expect(
      toolEnd?.type === "tool_end" && toolEnd.result,
    ).toMatch(/Permission denied/);
    expect(events.at(-1)).toMatchObject({ type: "run_end", reason: "completed" });
  });

  it("ask_all stop while waiting: stopped without successful tool execution", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage(
          [
            fauxToolCall(
              "read_file",
              { path: "note.txt" },
              { id: "call_read_stop_perm" },
            ),
          ],
          { stopReason: "toolUse" },
        ),
      ]);
    });
    await writeFile(join(dir, "note.txt"), "file-body", "utf8");
    await setAskAll(app);

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "ask stop" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const permissionSeen = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("no permission_request")),
        3000,
      );
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        events.push(event);
        if (event.type === "permission_request") {
          clearTimeout(timer);
          resolve(event.runId);
        }
      });
    });
    const ended = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no run_end: ${JSON.stringify(events)}`)),
        3000,
      );
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        if (event.type === "run_end") {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "read then stop at permission",
      } satisfies WsClientMessage),
    );

    const runId = await permissionSeen;
    const stopped = await app.inject({
      method: "POST",
      url: `/runs/${runId}/stop`,
    });
    expect(stopped.statusCode).toBe(200);
    expect(stopped.json<StopRunResponse>()).toEqual({ ok: true });

    await ended;
    ws.terminate();

    expect(events.some((e) => e.type === "tool_start")).toBe(false);
    expect(
      events.some((e) => e.type === "tool_end" && !e.isError),
    ).toBe(false);
    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      runId,
      reason: "stopped",
    });
  });

  it("after stop-during-tools, GET session has no unpaired toolCalls", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage(
          [fauxToolCall("read_file", { path: "note.txt" }, { id: "call_read_stop" })],
          { stopReason: "toolUse" },
        ),
        async (_context, options) => {
          await abortableDelay(10_000, options?.signal);
          return fauxAssistantMessage("late");
        },
      ]);
    });
    await writeFile(join(dir, "note.txt"), "file-body", "utf8");

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "stop tools" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const started = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no run_start")), 3000);
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        events.push(event);
        if (event.type === "run_start") {
          clearTimeout(timer);
          resolve(event.runId);
        }
      });
    });
    const ended = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no run_end: ${JSON.stringify(events)}`)),
        3000,
      );
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        if (event.type === "run_end") {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "read then stop",
      } satisfies WsClientMessage),
    );

    const runId = await started;
    await viWaitForToolEnd(events);
    const stopped = await app.inject({
      method: "POST",
      url: `/runs/${runId}/stop`,
    });
    expect(stopped.statusCode).toBe(200);
    await ended;
    ws.terminate();

    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      runId,
      reason: "stopped",
    });

    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const body = session.json<GetSessionResponse>();
    expect(unpairedToolCallAssistants(body.messages)).toEqual([]);
    expect(body.messages.some((m) => m.role === "tool")).toBe(true);
  });

  it("after stop during tool-call streaming, GET session keeps unpaired toolCalls", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runs-"));
    const runtime = createFauxAppModels({ tokensPerSecond: 4 });
    runtime.faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(
            "read_file",
            { path: "note-with-a-very-long-name-to-slow-tool-call-streaming.txt" },
            { id: "call_read_stream_stop" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage("late"),
    ]);
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      piModels: runtime.models,
      ...piTestPaths(dir),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });
    await app.ready();
    await writeFile(
      join(dir, "note-with-a-very-long-name-to-slow-tool-call-streaming.txt"),
      "file-body",
      "utf8",
    );

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "stop streaming tools" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const started = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no run_start")), 3000);
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        events.push(event);
        if (event.type === "run_start") {
          clearTimeout(timer);
          resolve(event.runId);
        }
      });
    });
    const ended = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no run_end: ${JSON.stringify(events)}`)),
        5000,
      );
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        if (event.type === "run_end") {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "read then stop mid stream",
      } satisfies WsClientMessage),
    );

    const runId = await started;
    await new Promise((resolve) => setTimeout(resolve, 80));
    const stopped = await app.inject({
      method: "POST",
      url: `/runs/${runId}/stop`,
    });
    expect(stopped.statusCode).toBe(200);
    await ended;
    ws.terminate();

    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      runId,
      reason: "stopped",
    });

    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const body = session.json<GetSessionResponse>();
    expect(unpairedToolCallAssistants(body.messages).length).toBeGreaterThan(0);
  });

  it("ask_all: WS disconnect while waiting cancels without tool execution", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage(
          [
            fauxToolCall(
              "read_file",
              { path: "note.txt" },
              { id: "call_read_disconnect" },
            ),
          ],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("should not run"),
      ]);
    });
    await writeFile(join(dir, "note.txt"), "file-body", "utf8");
    await setAskAll(app);

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "ask disconnect" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const permission = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no permission_request: ${JSON.stringify(events)}`)),
        3000,
      );
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        events.push(event);
        if (event.type === "permission_request") {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "read note",
      } satisfies WsClientMessage),
    );
    await permission;
    ws.close();

    await new Promise((r) => setTimeout(r, 200));

    expect(events.some((e) => e.type === "tool_start")).toBe(false);
    expect(events.some((e) => e.type === "tool_end")).toBe(false);

    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const body = session.json<GetSessionResponse>();
    expect(body.messages.some((m) => m.role === "tool")).toBe(false);
  });

  it("does not persist user message on /ws when session migration failed", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runs-mig-fail-"));
    const paths = piTestPaths(dir);
    await mkdir(paths.piSessionsDir, { recursive: true });
    await mkdir(join(paths.piSessionsDir, ".migrated-from-sqlite.json"), {
      recursive: true,
    });
    const store = new JsonlPiSessionStore(paths.piSessionsDir);
    const { id: sessionId } = await store.create({ title: "pre-migration" });

    const runtime = createFauxAppModels();
    runtime.faux.setResponses([fauxAssistantMessage("never")]);
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      piModels: runtime.models,
      ...paths,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });
    await app.ready();

    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws, 3000);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "must not persist",
      } satisfies WsClientMessage),
    );
    const events = await pending;
    ws.terminate();

    expect(events.some((e) => e.type === "error")).toBe(true);
    const err = events.find((e) => e.type === "error");
    expect(err?.type === "error" && err.message).toMatch(/migration/i);
    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      reason: "error",
    });

    const messages = await store.getMessages(sessionId);
    expect(messages).toHaveLength(0);
  });

  it("WS run against a corrupt session emits error and does not persist", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-runs-corrupt-"));
    const paths = piTestPaths(dir);
    await mkdir(paths.piSessionsDir, { recursive: true });
    const store = new JsonlPiSessionStore(paths.piSessionsDir);
    const { id: sessionId } = await store.create({ title: "corrupt" });
    const sessionPath = join(paths.piSessionsDir, `${sessionId}.jsonl`);
    await writeFile(sessionPath, "{not-json\n", "utf8");

    const runtime = createFauxAppModels();
    runtime.faux.setResponses([fauxAssistantMessage("never")]);
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      piModels: runtime.models,
      ...paths,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });
    await app.ready();

    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      rejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const ws = await app.injectWS("/ws");
      const pending = collectUntilEnd(ws, 3000);
      ws.send(
        JSON.stringify({
          type: "run",
          sessionId,
          content: "must not persist",
        } satisfies WsClientMessage),
      );
      const events = await pending;
      ws.terminate();

      expect(events.some((e) => e.type === "error")).toBe(true);
      expect(events.at(-1)).toMatchObject({
        type: "run_end",
        reason: "error",
      });
      expect(rejections).toEqual([]);

      const raw = await readFile(sessionPath, "utf8");
      expect(raw).toBe("{not-json\n");
      expect(raw).not.toContain("must not persist");
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  const ONE_PX_PNG =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  it("steers the active run without emitting a second run_start", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async () => {
          await abortableDelay(400);
          return fauxAssistantMessage("first");
        },
        fauxAssistantMessage("steered"),
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "steer" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
    await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
    const runStart = events.find((event) => event.type === "run_start");
    const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
    ws.send(
      JSON.stringify({
        type: "steer",
        sessionId,
        runId,
        content: "change direction",
      }),
    );
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
    expect(events.filter((event) => event.type === "run_start")).toHaveLength(1);
    expect(
      events
        .filter((event) => event.type === "message_delta")
        .map((event) => (event.type === "message_delta" ? event.delta : ""))
        .join(""),
    ).toContain("steered");
    expect(
      events.some((event) => event.type === "interjection_accepted"),
    ).toBe(true);
    const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    expect(
      session.json<GetSessionResponse>().messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
    ).toEqual([
      { role: "user", content: "start" },
      { role: "assistant", content: "first" },
      { role: "user", content: "change direction" },
      { role: "assistant", content: "steered" },
    ]);
    ws.terminate();
  });

  it("keeps steer history ordered for a subsequent run", async () => {
    const runtime = { faux: undefined as ReturnType<typeof createFauxAppModels>["faux"] | undefined };
    const app = await appWithFaux((created) => {
      runtime.faux = created.faux;
      created.faux.setResponses([
        async () => {
          await abortableDelay(400);
          return fauxAssistantMessage("first");
        },
        fauxAssistantMessage("steered"),
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "steer-then-run" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
    await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
    const runStart = events.find((event) => event.type === "run_start");
    const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
    ws.send(
      JSON.stringify({
        type: "steer",
        sessionId,
        runId,
        content: "change direction",
      }),
    );
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);

    runtime.faux?.setResponses([fauxAssistantMessage("again")]);
    const secondEnd = events.length;
    ws.send(JSON.stringify({ type: "run", sessionId, content: "next" }));
    await expect
      .poll(() => events.slice(secondEnd).some((event) => event.type === "run_end"))
      .toBe(true);
    expect(
      events.slice(secondEnd).some((event) => event.type === "run_start"),
    ).toBe(true);

    const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    expect(
      session.json<GetSessionResponse>().messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
    ).toEqual([
      { role: "user", content: "start" },
      { role: "assistant", content: "first" },
      { role: "user", content: "change direction" },
      { role: "assistant", content: "steered" },
      { role: "user", content: "next" },
      { role: "assistant", content: "again" },
    ]);
    ws.terminate();
  });

  it("runs two overlapping follow_ups on the same live run", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async () => {
          await abortableDelay(400);
          return fauxAssistantMessage("first");
        },
        fauxAssistantMessage("second"),
        fauxAssistantMessage("third"),
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "double-follow" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
    await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
    const runStart = events.find((event) => event.type === "run_start");
    const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "follow-one",
      }),
    );
    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "follow-two",
      }),
    );
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
    expect(events.filter((event) => event.type === "run_start")).toHaveLength(1);
    expect(
      events
        .filter((event) => event.type === "message_delta")
        .map((event) => (event.type === "message_delta" ? event.delta : ""))
        .join(""),
    ).toContain("second");
    expect(
      events
        .filter((event) => event.type === "message_delta")
        .map((event) => (event.type === "message_delta" ? event.delta : ""))
        .join(""),
    ).toContain("third");
    const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    expect(
      session.json<GetSessionResponse>().messages.some(
        (message) => message.role === "user" && message.content === "follow-one",
      ),
    ).toBe(true);
    expect(
      session.json<GetSessionResponse>().messages.some(
        (message) => message.role === "user" && message.content === "follow-two",
      ),
    ).toBe(true);
    ws.terminate();
  });

  it("emits queue_updated after follow_up and queue_item_applied when consumed", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async () => {
          await abortableDelay(300);
          return fauxAssistantMessage("first");
        },
        fauxAssistantMessage("second"),
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "queue-visible" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
    await expect
      .poll(() => events.find((event) => event.type === "run_start"))
      .toBeTruthy();
    const runStart = events.find((event) => event.type === "run_start");
    const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "queued later",
      }),
    );
    await expect
      .poll(() =>
        events.some(
          (event) =>
            event.type === "queue_updated" &&
            event.items.some((item) => item.content === "queued later"),
        ),
      )
      .toBe(true);
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(
      true,
    );
    expect(
      events.some(
        (event) =>
          event.type === "queue_item_applied" &&
          event.item.content === "queued later",
      ),
    ).toBe(true);
    ws.terminate();
  });

  it("withdraws one of two follow-ups and keeps the other", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async (_context, options) => {
          await abortableDelay(10_000, options?.signal);
          return fauxAssistantMessage("should-not-finish");
        },
        fauxAssistantMessage("kept"),
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "queue-withdraw" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "please hang" }));
    await expect
      .poll(() => events.find((event) => event.type === "run_start"))
      .toBeTruthy();
    const runStart = events.find((event) => event.type === "run_start");
    const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "drop me",
      }),
    );
    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "keep me",
      }),
    );
    await expect
      .poll(() => {
        const updated = [...events]
          .reverse()
          .find((event) => event.type === "queue_updated");
        return updated && updated.type === "queue_updated"
          ? updated.items.length
          : 0;
      })
      .toBe(2);
    const latest = [...events]
      .reverse()
      .find((event) => event.type === "queue_updated");
    const dropId =
      latest && latest.type === "queue_updated"
        ? latest.items.find((item) => item.content === "drop me")?.id
        : undefined;
    ws.send(
      JSON.stringify({
        type: "queue_withdraw",
        sessionId,
        runId,
        itemId: dropId,
      }),
    );
    await expect
      .poll(() => events.some((event) => event.type === "queue_withdrawn"))
      .toBe(true);
    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    expect(
      session
        .json<GetSessionResponse>()
        .messages.some((message) => message.content === "drop me"),
    ).toBe(false);
    expect(
      session
        .json<GetSessionResponse>()
        .messages.some((message) => message.content === "keep me"),
    ).toBe(true);
    ws.terminate();
  });

  it("runs a follow-up on the same run after the first answer", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async () => {
          await abortableDelay(400);
          return fauxAssistantMessage("first");
        },
        fauxAssistantMessage("later"),
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "follow" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
    await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
    const runStart = events.find((event) => event.type === "run_start");
    const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "after this",
      }),
    );
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
    expect(events.filter((event) => event.type === "run_start")).toHaveLength(1);
    expect(
      events
        .filter((event) => event.type === "message_delta")
        .map((event) => (event.type === "message_delta" ? event.delta : ""))
        .join(""),
    ).toContain("later");
    const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    expect(
      session.json<GetSessionResponse>().messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
    ).toEqual([
      { role: "user", content: "start" },
      { role: "assistant", content: "first" },
      { role: "user", content: "after this" },
      { role: "assistant", content: "later" },
    ]);
    ws.terminate();
  });

  it("keeps follow-up history ordered for a subsequent run", async () => {
    const runtime = { faux: undefined as ReturnType<typeof createFauxAppModels>["faux"] | undefined };
    const app = await appWithFaux((created) => {
      runtime.faux = created.faux;
      created.faux.setResponses([
        async () => {
          await abortableDelay(400);
          return fauxAssistantMessage("first");
        },
        fauxAssistantMessage("later"),
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "follow-then-run" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
    await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
    const runStart = events.find((event) => event.type === "run_start");
    const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "after this",
      }),
    );
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);

    runtime.faux?.setResponses([fauxAssistantMessage("again")]);
    const secondEnd = events.length;
    ws.send(JSON.stringify({ type: "run", sessionId, content: "next" }));
    await expect
      .poll(() => events.slice(secondEnd).some((event) => event.type === "run_end"))
      .toBe(true);

    const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    expect(
      session.json<GetSessionResponse>().messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
    ).toEqual([
      { role: "user", content: "start" },
      { role: "assistant", content: "first" },
      { role: "user", content: "after this" },
      { role: "assistant", content: "later" },
      { role: "user", content: "next" },
      { role: "assistant", content: "again" },
    ]);
    ws.terminate();
  });

  it("rejects steer for an unknown run without ending another session", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("ok")]);
    });
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(
      JSON.stringify({
        type: "steer",
        sessionId: "missing",
        runId: "missing-run",
        content: "nope",
      }),
    );
    await expect.poll(() => events.some((event) => event.type === "error")).toBe(true);
    expect(events.some((event) => event.type === "run_end")).toBe(false);
    ws.terminate();
  });

  it("rejects a second run while the same session is active", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async () => {
          await abortableDelay(400);
          return fauxAssistantMessage("first");
        },
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "busy" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
    await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
    ws.send(JSON.stringify({ type: "run", sessionId, content: "again" }));
    await expect
      .poll(() =>
        events.some(
          (event) =>
            event.type === "error" && /已有进行中的运行/.test(event.message),
        ),
      )
      .toBe(true);
    expect(events.some((event) => event.type === "run_end")).toBe(false);
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
    expect(events.filter((event) => event.type === "run_end")).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: "run_end", reason: "completed" });
    ws.terminate();
  });

  it("allows only one run_start when two runs overlap on the same session", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async () => {
          await abortableDelay(400);
          return fauxAssistantMessage("first");
        },
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "overlap" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "one" }));
    ws.send(JSON.stringify({ type: "run", sessionId, content: "two" }));
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
    expect(events.filter((event) => event.type === "run_start")).toHaveLength(1);
    ws.terminate();
  });

  it("rejects steer when sessionId does not match the live run", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async () => {
          await abortableDelay(400);
          return fauxAssistantMessage("first");
        },
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "steer-mismatch" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "start" }));
    await expect.poll(() => events.find((event) => event.type === "run_start")).toBeTruthy();
    const runStart = events.find((event) => event.type === "run_start");
    const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
    ws.send(
      JSON.stringify({
        type: "steer",
        sessionId: "other-session",
        runId,
        content: "wrong session",
      }),
    );
    await expect.poll(() =>
      events.some(
        (event) =>
          event.type === "error" && /当前没有可插话的运行/.test(event.message),
      ),
    ).toBe(true);
    expect(
      events.some((event) => event.type === "interjection_rejected"),
    ).toBe(true);
    expect(events.some((event) => event.type === "run_end")).toBe(false);
    ws.terminate();
  });

  it("does not reserve the session when capability validation fails", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("ok"), fauxAssistantMessage("second")]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "cap-before-reserve" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const badWs = await app.injectWS("/ws");
    const badPending = collectUntilEnd(badWs);
    badWs.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "bad",
        images: [{ mimeType: "image/svg+xml", data: ONE_PX_PNG }],
      }),
    );
    const badEvents = await badPending;
    badWs.terminate();
    expect(badEvents.some((event) => event.type === "run_start")).toBe(false);
    expect(badEvents.some((event) => event.type === "error")).toBe(true);

    const goodWs = await app.injectWS("/ws");
    const goodPending = collectUntilEnd(goodWs);
    goodWs.send(JSON.stringify({ type: "run", sessionId, content: "good" }));
    const goodEvents = await goodPending;
    goodWs.terminate();
    expect(goodEvents.some((event) => event.type === "run_start")).toBe(true);
    expect(
      goodEvents.some(
        (event) =>
          event.type === "error" && /已有进行中的运行/.test(event.message),
      ),
    ).toBe(false);
  });

  it("rejects an invalid WS run thinkingLevel as invalid message", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("ok")]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "thinking" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "hi",
        thinkingLevel: "turbo",
      }),
    );
    const events = await pending;
    ws.terminate();
    expect(events.some((event) => event.type === "run_start")).toBe(false);
    expect(events.some((event) => event.type === "error" && event.message === "invalid message")).toBe(
      true,
    );
  });

  it("rejects a thinking level the current model does not support", async () => {
    const app = await appWithFaux(
      ({ faux }) => {
        faux.setResponses([fauxAssistantMessage("ok")]);
      },
      { reasoning: true },
    );
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "thinking-level" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "hi",
        thinkingLevel: "max",
      }),
    );
    const events = await pending;
    ws.terminate();
    expect(events.some((event) => event.type === "run_start")).toBe(false);
    expect(
      events.some(
        (event) =>
          event.type === "error" && /不支持该思考强度/.test(event.message),
      ),
    ).toBe(true);
  });

  it("keeps an unconsumed follow-up user message after stop", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async (_context, options) => {
          await abortableDelay(10_000, options?.signal);
          return fauxAssistantMessage("should-not-finish");
        },
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "stop-keep-follow" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const started = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no run_start")), 3000);
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        events.push(event);
        if (event.type === "run_start") {
          clearTimeout(timer);
          resolve(event.runId);
        }
      });
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "please hang" }));
    const runId = await started;
    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "queued later",
      }),
    );
    await expect
      .poll(async () => {
        const session = await app.inject({
          method: "GET",
          url: `/sessions/${sessionId}`,
        });
        return session
          .json<GetSessionResponse>()
          .messages.some((message) => message.content === "queued later");
      })
      .toBe(true);

    const stopped = await app.inject({
      method: "POST",
      url: `/runs/${runId}/stop`,
    });
    expect(stopped.statusCode).toBe(200);
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);

    const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    const messages = session.json<GetSessionResponse>().messages;
    expect(messages[0]).toMatchObject({ role: "user", content: "please hang" });
    expect(messages.some((message) => message.content === "queued later")).toBe(
      true,
    );
    expect(
      messages.findIndex((message) => message.content === "please hang"),
    ).toBeLessThan(
      messages.findIndex((message) => message.content === "queued later"),
    );
    ws.terminate();
  });

  it("keeps an unconsumed follow-up even when its text matches an earlier user message", async () => {
    const runtime = {
      faux: undefined as ReturnType<typeof createFauxAppModels>["faux"] | undefined,
    };
    const app = await appWithFaux((created) => {
      runtime.faux = created.faux;
      created.faux.setResponses([fauxAssistantMessage("first done")]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "stop-keep-dup-text" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const firstEvents: RunEvent[] = [];
    ws.on("message", (data) => {
      firstEvents.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "same later" }));
    await expect
      .poll(() => firstEvents.some((event) => event.type === "run_end"))
      .toBe(true);

    runtime.faux?.setResponses([
      async (_context, options) => {
        await abortableDelay(10_000, options?.signal);
        return fauxAssistantMessage("should-not-finish");
      },
    ]);
    const started = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no run_start")), 3000);
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        if (event.type === "run_start" && event.runId) {
          clearTimeout(timer);
          resolve(event.runId);
        }
      });
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "please hang" }));
    const runId = await started;
    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "same later",
      }),
    );
    await expect
      .poll(async () => {
        const session = await app.inject({
          method: "GET",
          url: `/sessions/${sessionId}`,
        });
        return session
          .json<GetSessionResponse>()
          .messages.filter((message) => message.content === "same later").length;
      })
      .toBe(2);

    const stopped = await app.inject({
      method: "POST",
      url: `/runs/${runId}/stop`,
    });
    expect(stopped.statusCode).toBe(200);
    await expect
      .poll(() => firstEvents.filter((event) => event.type === "run_end").length)
      .toBe(2);

    const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    const sameLater = session
      .json<GetSessionResponse>()
      .messages.filter((message) => message.content === "same later");
    expect(sameLater).toHaveLength(2);
    ws.terminate();
  });

  it("rejects follow_up after stop without persisting", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async (_context, options) => {
          await abortableDelay(10_000, options?.signal);
          return fauxAssistantMessage("should-not-finish");
        },
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "stop-follow" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const started = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no run_start")), 3000);
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        events.push(event);
        if (event.type === "run_start") {
          clearTimeout(timer);
          resolve(event.runId);
        }
      });
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "hang" }));
    const runId = await started;
    const stopped = await app.inject({
      method: "POST",
      url: `/runs/${runId}/stop`,
    });
    expect(stopped.statusCode).toBe(200);
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);

    const before = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    const userCountBefore = before
      .json<GetSessionResponse>()
      .messages.filter((message) => message.role === "user").length;

    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "after stop",
      }),
    );
    await expect.poll(() =>
      events.some(
        (event) =>
          event.type === "error" && /当前没有可插话的运行/.test(event.message),
      ),
    ).toBe(true);

    const after = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    expect(
      after
        .json<GetSessionResponse>()
        .messages.filter((message) => message.role === "user"),
    ).toHaveLength(userCountBefore);
    ws.terminate();
  });

  it("rejects follow_up after the run has settled without persisting", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("done")]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "late-follow" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    ws.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    ws.send(JSON.stringify({ type: "run", sessionId, content: "hello" }));
    await expect.poll(() => events.some((event) => event.type === "run_end")).toBe(true);
    const runStart = events.find((event) => event.type === "run_start");
    const runId = runStart && runStart.type === "run_start" ? runStart.runId : "";
    const before = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    const userCountBefore = before
      .json<GetSessionResponse>()
      .messages.filter((message) => message.role === "user").length;
    expect(userCountBefore).toBe(1);

    ws.send(
      JSON.stringify({
        type: "follow_up",
        sessionId,
        runId,
        content: "too late",
      }),
    );
    await expect.poll(() =>
      events.some(
        (event) =>
          event.type === "error" && /当前没有可插话的运行/.test(event.message),
      ),
    ).toBe(true);

    const after = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    expect(
      after
        .json<GetSessionResponse>()
        .messages.filter((message) => message.role === "user"),
    ).toHaveLength(userCountBefore);
    expect(
      after.json<GetSessionResponse>().messages.some(
        (message) => message.content === "too late",
      ),
    ).toBe(false);
    ws.terminate();
  });

  it("persists image attachments on the user message", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("seen")]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "image" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "看图",
        images: [{ mimeType: "image/png", data: ONE_PX_PNG }],
      }),
    );
    await pending;
    const session = await app.inject({ method: "GET", url: `/sessions/${sessionId}` });
    expect(session.json<GetSessionResponse>().messages[0]).toMatchObject({
      role: "user",
      content: "看图",
      images: [{ mimeType: "image/png", data: ONE_PX_PNG }],
    });
    ws.terminate();
  });

  it("rejects an illegal image before run_start", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("nope")]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "bad-image" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "看图",
        images: [{ mimeType: "image/svg+xml", data: ONE_PX_PNG }],
      }),
    );
    const events = await pending;
    expect(events.some((event) => event.type === "run_start")).toBe(false);
    expect(events.some((event) => event.type === "error")).toBe(true);
    ws.terminate();
  });

  it("continues after an error without appending a new user message", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        fauxAssistantMessage("partial", {
          stopReason: "error",
          errorMessage: "model failed",
        }),
        fauxAssistantMessage("recovered"),
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "continue-error" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();

    const firstWs = await app.injectWS("/ws");
    const firstPending = collectUntilEnd(firstWs);
    firstWs.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "try once",
      } satisfies WsClientMessage),
    );
    const firstEvents = await firstPending;
    firstWs.terminate();
    expect(firstEvents.at(-1)).toMatchObject({ type: "run_end", reason: "error" });

    const continueWs = await app.injectWS("/ws");
    const continuePending = collectUntilEnd(continueWs);
    continueWs.send(JSON.stringify({ type: "continue", sessionId }));
    const continueEvents = await continuePending;
    continueWs.terminate();
    expect(continueEvents.at(-1)).toMatchObject({
      type: "run_end",
      reason: "completed",
    });
    expect(
      continueEvents
        .filter((event) => event.type === "message_delta")
        .map((event) => (event.type === "message_delta" ? event.delta : ""))
        .join(""),
    ).toContain("recovered");

    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const messages = session.json<GetSessionResponse>().messages;
    expect(messages.filter((message) => message.role === "user")).toHaveLength(1);
    expect(messages.some((message) => message.content.includes("partial"))).toBe(
      true,
    );
    expect(messages.at(-1)?.content).toBe("recovered");
  });

  it("rejects continue after a completed run", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("ok")]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "continue-completed" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const runWs = await app.injectWS("/ws");
    const runPending = collectUntilEnd(runWs);
    runWs.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "hello",
      } satisfies WsClientMessage),
    );
    await runPending;
    runWs.terminate();

    const continueWs = await app.injectWS("/ws");
    const continuePending = collectUntilEnd(continueWs);
    continueWs.send(JSON.stringify({ type: "continue", sessionId }));
    const events = await continuePending;
    continueWs.terminate();
    expect(events.some((event) => event.type === "run_start")).toBe(false);
    expect(events.some((event) => event.type === "error")).toBe(true);
  });

  it("continues after a stopped run without appending a new user message", async () => {
    let fauxRef: ReturnType<typeof createFauxAppModels>["faux"] | undefined;
    const app = await appWithFaux(({ faux }) => {
      fauxRef = faux;
      faux.setResponses([
        async (_context, options) => {
          await abortableDelay(10_000, options?.signal);
          return fauxAssistantMessage("late");
        },
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "continue-stopped" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const runWs = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    const started = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no run_start")), 3000);
      runWs.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        events.push(event);
        if (event.type === "run_start") {
          clearTimeout(timer);
          resolve(event.runId);
        }
      });
    });
    const ended = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no run_end")), 3000);
      runWs.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        if (event.type === "run_end") {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    runWs.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "please hang",
      } satisfies WsClientMessage),
    );
    const runId = await started;
    await app.inject({ method: "POST", url: `/runs/${runId}/stop` });
    await ended;
    runWs.terminate();
    fauxRef?.setResponses([fauxAssistantMessage("resumed")]);

    const continueWs = await app.injectWS("/ws");
    const continuePending = collectUntilEnd(continueWs);
    continueWs.send(JSON.stringify({ type: "continue", sessionId }));
    const continueEvents = await continuePending;
    continueWs.terminate();
    expect(continueEvents.at(-1)).toMatchObject({
      type: "run_end",
      reason: "completed",
    });
    expect(
      continueEvents
        .filter((event) => event.type === "message_delta")
        .map((event) => (event.type === "message_delta" ? event.delta : ""))
        .join(""),
    ).toContain("resumed");
    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const messages = session.json<GetSessionResponse>().messages;
    expect(messages.filter((message) => message.role === "user")).toHaveLength(1);
    expect(messages.at(-1)?.content).toBe("resumed");
  });

  it("rejects continue while the session is busy", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async (_context, options) => {
          await abortableDelay(10_000, options?.signal);
          return fauxAssistantMessage("late");
        },
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "continue-busy" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "hold",
      } satisfies WsClientMessage),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    const busyWs = await app.injectWS("/ws");
    const events: RunEvent[] = [];
    busyWs.on("message", (data) => {
      events.push(JSON.parse(data.toString()) as RunEvent);
    });
    busyWs.send(JSON.stringify({ type: "continue", sessionId }));
    await expect
      .poll(() =>
        events.some(
          (event) =>
            event.type === "error" && /已有进行中的运行/.test(event.message),
        ),
      )
      .toBe(true);
    busyWs.terminate();
    ws.terminate();
  });

  it("compacts older turns at 80% of the window and keeps full JSONL history", async () => {
    const app = await appWithFaux(
      ({ faux }) => {
        faux.setResponses([
          fauxAssistantMessage("older summary"),
          fauxAssistantMessage("after compact"),
        ]);
      },
      { contextWindow: 80 },
    );
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "compact" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const store = new JsonlPiSessionStore(join(dir, "pi-sessions"));
    const usage = {
      input: 10,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 70,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    for (let i = 1; i <= 5; i += 1) {
      await store.appendMessages(sessionId, [
        { role: "user", content: `old-user-${i}`, timestamp: Date.now() },
        {
          role: "assistant",
          content: [{ type: "text", text: `old-assistant-${i}` }],
          api: "faux",
          provider: "openai",
          model: "gpt-4.1",
          usage,
          stopReason: "stop",
          timestamp: Date.now(),
        },
      ]);
    }

    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "new-user",
      } satisfies WsClientMessage),
    );
    const events = await pending;
    ws.terminate();
    expect(events.some((event) => event.type === "context_compacted")).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "run_end", reason: "completed" });

    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const contents = session
      .json<GetSessionResponse>()
      .messages.map((message) => message.content);
    expect(contents).toContain("old-user-1");
    expect(contents).toContain("new-user");
    expect(contents).toContain("after compact");
    const compact = JSON.parse(
      await readFile(join(dir, "pi-sessions", `${sessionId}.compact.json`), "utf8"),
    ) as { keptFromMessageId: string; summary: string };
    expect(compact.summary).toContain("older summary");
  });

  it("fails the run and leaves JSONL history when summarize fails", async () => {
    const app = await appWithFaux(
      ({ faux }) => {
        faux.setResponses([
          async () => {
            throw new Error("summarize failed");
          },
        ]);
      },
      { contextWindow: 80 },
    );
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "compact-fail" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const store = new JsonlPiSessionStore(join(dir, "pi-sessions"));
    const usage = {
      input: 10,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 70,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    await store.appendMessages(sessionId, [
      { role: "user", content: "keep-user-1", timestamp: Date.now() },
      {
        role: "assistant",
        content: [{ type: "text", text: "keep-assistant-1" }],
        api: "faux",
        provider: "openai",
        model: "gpt-4.1",
        usage,
        stopReason: "stop",
        timestamp: Date.now(),
      },
      { role: "user", content: "keep-user-2", timestamp: Date.now() },
      {
        role: "assistant",
        content: [{ type: "text", text: "keep-assistant-2" }],
        api: "faux",
        provider: "openai",
        model: "gpt-4.1",
        usage,
        stopReason: "stop",
        timestamp: Date.now(),
      },
      { role: "user", content: "keep-user-3", timestamp: Date.now() },
      {
        role: "assistant",
        content: [{ type: "text", text: "keep-assistant-3" }],
        api: "faux",
        provider: "openai",
        model: "gpt-4.1",
        usage,
        stopReason: "stop",
        timestamp: Date.now(),
      },
      { role: "user", content: "keep-user-4", timestamp: Date.now() },
      {
        role: "assistant",
        content: [{ type: "text", text: "keep-assistant-4" }],
        api: "faux",
        provider: "openai",
        model: "gpt-4.1",
        usage,
        stopReason: "stop",
        timestamp: Date.now(),
      },
      { role: "user", content: "keep-user-5", timestamp: Date.now() },
      {
        role: "assistant",
        content: [{ type: "text", text: "keep-assistant-5" }],
        api: "faux",
        provider: "openai",
        model: "gpt-4.1",
        usage,
        stopReason: "stop",
        timestamp: Date.now(),
      },
    ]);

    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "trigger-compact",
      } satisfies WsClientMessage),
    );
    const events = await pending;
    ws.terminate();
    expect(events.at(-1)).toMatchObject({ type: "run_end", reason: "error" });
    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const contents = session
      .json<GetSessionResponse>()
      .messages.map((message) => message.content);
    expect(contents).toContain("keep-user-1");
    expect(contents).toContain("keep-assistant-5");
  });

  it("manually compacts more than 4 turns without rewriting JSONL", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("manual summary")]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "manual-compact" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const store = new JsonlPiSessionStore(join(dir, "pi-sessions"));
    for (let i = 1; i <= 5; i += 1) {
      await store.appendMessages(sessionId, [
        { role: "user", content: `manual-user-${i}`, timestamp: Date.now() },
        {
          role: "assistant",
          content: [{ type: "text", text: `manual-assistant-${i}` }],
          api: "faux",
          provider: "openai",
          model: "gpt-4.1",
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: "stop",
          timestamp: Date.now(),
        },
      ]);
    }

    const compact = await app.inject({
      method: "POST",
      url: `/sessions/${sessionId}/compact`,
    });
    expect(compact.statusCode).toBe(200);
    expect(compact.json<CompactSessionResponse>()).toEqual({
      compacted: true,
      message: "已压缩较早上下文，完整记录仍可回看",
    });
    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    const contents = session
      .json<GetSessionResponse>()
      .messages.map((message) => message.content);
    expect(contents).toContain("manual-user-1");
    expect(contents).toContain("manual-assistant-5");
    const sidecar = JSON.parse(
      await readFile(join(dir, "pi-sessions", `${sessionId}.compact.json`), "utf8"),
    ) as { summary: string; keptFromMessageId: string };
    expect(sidecar.summary).toContain("manual summary");

    const again = await app.inject({
      method: "POST",
      url: `/sessions/${sessionId}/compact`,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json<CompactSessionResponse>()).toEqual({ compacted: false });
  });

  it("rejects manual compact while the session is busy", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([
        async (_context, options) => {
          await abortableDelay(10_000, options?.signal);
          return fauxAssistantMessage("late");
        },
      ]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "compact-busy" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const started = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no run_start")), 3000);
      ws.on("message", (data) => {
        const event = JSON.parse(data.toString()) as RunEvent;
        if (event.type === "run_start") {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "hold",
      } satisfies WsClientMessage),
    );
    await started;
    const compact = await app.inject({
      method: "POST",
      url: `/sessions/${sessionId}/compact`,
    });
    expect(compact.statusCode).toBe(409);
    ws.terminate();
  });

  it("fails the run when the compact sidecar is corrupt", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("should-not-run")]);
    });
    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "compact-corrupt" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const store = new JsonlPiSessionStore(join(dir, "pi-sessions"));
    await store.appendMessages(sessionId, [
      { role: "user", content: "keep-me", timestamp: Date.now() },
    ]);
    await writeFile(
      join(dir, "pi-sessions", `${sessionId}.compact.json`),
      "{not-json",
      "utf8",
    );

    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "next",
      } satisfies WsClientMessage),
    );
    const events = await pending;
    ws.terminate();
    expect(events.at(-1)).toMatchObject({ type: "run_end", reason: "error" });
    const session = await app.inject({
      method: "GET",
      url: `/sessions/${sessionId}`,
    });
    expect(
      session.json<GetSessionResponse>().messages.map((message) => message.content),
    ).toContain("keep-me");
  });

  it("blocks compare runs when required tools are missing", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("should-not-run")]);
    });
    const current = await app.inject({ method: "GET", url: "/config" });
    const config = current.json<AppConfig>();
    const updated = await app.inject({
      method: "PUT",
      url: "/config",
      payload: {
        ...config,
        agents: {
          ...config.agents,
          default: {
            ...config.agents.default,
            tools: {
              ...config.agents.default.tools,
              builtin: ["http_fetch"],
            },
          },
        },
      },
    });
    expect(updated.statusCode).toBe(200);

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "compare-block" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "比较 old.md 和 new.md 的差异",
      } satisfies WsClientMessage),
    );
    const events = await pending;
    ws.terminate();

    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "error",
          message: expect.stringContaining("比对缺少工具"),
        }),
      ]),
    );
    expect(events.at(-1)).toMatchObject({ type: "run_end", reason: "error" });
  });

  it("still runs ordinary chat when compare tools are missing", async () => {
    const app = await appWithFaux(({ faux }) => {
      faux.setResponses([fauxAssistantMessage("OK")]);
    });
    const current = await app.inject({ method: "GET", url: "/config" });
    const config = current.json<AppConfig>();
    const updated = await app.inject({
      method: "PUT",
      url: "/config",
      payload: {
        ...config,
        agents: {
          ...config.agents,
          default: {
            ...config.agents.default,
            tools: {
              ...config.agents.default.tools,
              builtin: ["http_fetch"],
            },
          },
        },
      },
    });
    expect(updated.statusCode).toBe(200);

    const created = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { title: "ordinary-chat" },
    });
    const { id: sessionId } = created.json<CreateSessionResponse>();
    const ws = await app.injectWS("/ws");
    const pending = collectUntilEnd(ws);
    ws.send(
      JSON.stringify({
        type: "run",
        sessionId,
        content: "Reply with exactly: OK",
      } satisfies WsClientMessage),
    );
    const events = await pending;
    ws.terminate();

    expect(events.at(-1)).toMatchObject({
      type: "run_end",
      reason: "completed",
    });
  });
});

async function viWaitForToolEnd(events: RunEvent[]): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 2000) {
    if (events.some((e) => e.type === "tool_end")) {
      return;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function setAskAll(
  app: Awaited<ReturnType<typeof createApp>>,
): Promise<void> {
  const current = await app.inject({ method: "GET", url: "/config" });
  expect(current.statusCode).toBe(200);
  const config = current.json<AppConfig>();
  const updated = await app.inject({
    method: "PUT",
    url: "/config",
    payload: {
      ...config,
      permissions: { mode: "ask_all", allowlist: [] },
    },
  });
  expect(updated.statusCode).toBe(200);
}

function unpairedToolCallAssistants(
  messages: GetSessionResponse["messages"],
): number[] {
  const unpaired: number[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i];
    if (message?.role !== "assistant") {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(message.content);
    } catch {
      continue;
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      continue;
    }
    if (
      !parsed.every((call) => call && typeof call === "object" && "id" in call)
    ) {
      continue;
    }
    const hasFollowingTool = messages.slice(i + 1).some((m) => m.role === "tool");
    if (!hasFollowingTool) {
      unpaired.push(i);
    }
  }
  return unpaired;
}
