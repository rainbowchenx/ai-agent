import { defaultResourceLimits } from "@agent2026/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig, RunEvent } from "@agent2026/shared";
import { emptyProjection } from "@/lib/apply-run-event";

const fetchConfig = vi.fn();
const fetchModels = vi.fn();
const fetchHealth = vi.fn();
const getServerBaseUrl = vi.fn();
const getServerAuth = vi.fn();
const setApiAuthToken = vi.fn();
const listSessions = vi.fn();
const listSessionRuns = vi.fn();
const getSession = vi.fn();
const patchSession = vi.fn();
const deleteSessionApi = vi.fn();
const compactSessionApi = vi.fn();

vi.mock("@/lib/api", () => ({
  compactSession: (...args: unknown[]) => compactSessionApi(...args),
  createSession: vi.fn(),
  deleteSession: (...args: unknown[]) => deleteSessionApi(...args),
  fetchConfig: (...args: unknown[]) => fetchConfig(...args),
  fetchModels: (...args: unknown[]) => fetchModels(...args),
  fetchHealth: (...args: unknown[]) => fetchHealth(...args),
  getRunTrace: vi.fn(),
  getServerBaseUrl: (...args: unknown[]) => getServerBaseUrl(...args),
  getServerAuth: (...args: unknown[]) => getServerAuth(...args),
  setApiAuthToken: (...args: unknown[]) => setApiAuthToken(...args),
  getSession: (...args: unknown[]) => getSession(...args),
  fetchSessionPreview: vi.fn(),
  listSessionRuns: (...args: unknown[]) => listSessionRuns(...args),
  listSessions: (...args: unknown[]) => listSessions(...args),
  patchSession: (...args: unknown[]) => patchSession(...args),
  putConfig: vi.fn(),
  stopRun: (...args: unknown[]) => stopRun(...args),
}));

let socketOnEvent: ((event: RunEvent) => void) | undefined;
let disconnect: () => void;
let reconnect: () => void;
const permission = vi.fn();
const stopRun = vi.fn();
const sendSteer = vi.fn();
const sendFollowUp = vi.fn();
const sendQueueWithdraw = vi.fn();
const sendRun = vi.fn();
const sendContinue = vi.fn();

vi.mock("@/lib/ws-client", () => ({
  RunSocket: class {
    constructor(
      _getBaseUrl: () => string,
      onEvent: (event: RunEvent) => void,
      onDisconnect: () => void,
      _getToken: () => string,
      onReconnect: () => void,
    ) {
      socketOnEvent = onEvent;
      disconnect = onDisconnect;
      reconnect = onReconnect;
    }
    connect(): void {}
    close(): void {}
    sendRun(...args: unknown[]): void {
      sendRun(...args);
    }
    sendSteer(...args: unknown[]): void {
      sendSteer(...args);
    }
    sendFollowUp(...args: unknown[]): void {
      sendFollowUp(...args);
    }
    sendQueueWithdraw(...args: unknown[]): void {
      sendQueueWithdraw(...args);
    }
    sendContinue(...args: unknown[]): void {
      sendContinue(...args);
    }
    sendPermissionResponse(...args: unknown[]): void { permission(...args); }
  },
}));

function sampleConfig(thinkingLevel: AppConfig["agents"]["default"]["thinkingLevel"] = "off"): AppConfig {
  return {
    providers: {
      default: "openai",
      entries: {
        openai: {
          type: "openai_compatible",
          baseUrl: "https://api.openai.com/v1",
          apiKeyEnv: "OPENAI_API_KEY",
          models: ["gpt-4.1"],
        },
      },
    },
    agents: {
      default: {
        model: "openai/gpt-4.1",
        systemPrompt: "",
        tools: { builtin: ["read_file"], mcpServers: [], sidecars: [] },
        thinkingLevel,
      },
    },
    resources: defaultResourceLimits(),
    permissions: { mode: "default", allowlist: [] },
    a2a: { enabled: false },
  };
}

describe("session store", () => {
  beforeEach(() => {
    fetchConfig.mockReset();
    fetchModels.mockReset();
    fetchHealth.mockReset();
    getServerBaseUrl.mockReset();
    getServerAuth.mockReset();
    setApiAuthToken.mockReset();
    listSessions.mockReset();
    listSessionRuns.mockReset();
    getSession.mockReset();
    getSession.mockResolvedValue({ id: "s1", messages: [] });
    patchSession.mockReset();
    deleteSessionApi.mockReset();
    compactSessionApi.mockReset();
    permission.mockReset();
    stopRun.mockReset();
    sendSteer.mockReset();
    sendFollowUp.mockReset();
    sendQueueWithdraw.mockReset();
    sendRun.mockReset();
    sendContinue.mockReset();
    socketOnEvent = undefined;
    fetchHealth.mockResolvedValue({ ok: true, version: "test" });
    getServerBaseUrl.mockResolvedValue("http://127.0.0.1:9800");
    getServerAuth.mockResolvedValue({
      baseUrl: "http://127.0.0.1:9800",
      token: "test-token",
      instanceId: "instance-1",
    });
    listSessions.mockResolvedValue([]);
    listSessionRuns.mockResolvedValue({ runs: [] });
    fetchConfig.mockResolvedValue(sampleConfig("low"));
    fetchModels.mockResolvedValue({
      models: [
        {
          ref: "openai/gpt-4.1",
          reasoning: true,
          input: ["text", "image"],
          thinkingLevels: [
            "off",
            "minimal",
            "low",
            "medium",
            "high",
            "xhigh",
            "max",
          ],
          contextWindow: 128000,
        },
      ],
    });
  });

  afterEach(async () => {
    const { useSessionStore } = await import("./session-store.js");
    useSessionStore.setState({
      reading: null,
      baseUrl: "",
      config: null,
      thinkingLevel: "off",
      modelCapabilities: [],
      selectedSessionId: null,
      sessions: [],
      run: emptyProjection(),
      ready: false,
      error: null,
      report: null,
      evidence: [],
      preview: null,
      mainView: "chat",
      interjectionStatus: null,
    });
  });

  it("initializes thinking level on first load and keeps a temporary workbench value later", async () => {
    const { useSessionStore } = await import("./session-store.js");
    useSessionStore.setState({
      baseUrl: "http://127.0.0.1:9800",
      config: null,
      thinkingLevel: "off",
    });

    await useSessionStore.getState().loadConfig();
    expect(useSessionStore.getState().thinkingLevel).toBe("low");

    useSessionStore.getState().setThinkingLevel("high");
    fetchConfig.mockResolvedValue(sampleConfig("medium"));
    await useSessionStore.getState().loadConfig();
    expect(useSessionStore.getState().thinkingLevel).toBe("high");
    expect(useSessionStore.getState().config?.agents.default.thinkingLevel).toBe(
      "medium",
    );
  });

  it("clamps the workbench thinking level to the current model capability", async () => {
    const { useSessionStore } = await import("./session-store.js");
    fetchModels.mockResolvedValue({
      models: [
        {
          ref: "openai/gpt-4.1",
          reasoning: false,
          input: ["text"],
          thinkingLevels: ["off"],
          contextWindow: 80,
        },
      ],
    });
    useSessionStore.setState({
      baseUrl: "http://127.0.0.1:9800",
      config: null,
      thinkingLevel: "off",
    });

    await useSessionStore.getState().loadConfig();
    expect(useSessionStore.getState().thinkingLevel).toBe("off");
    expect(useSessionStore.getState().modelCapabilities[0]?.contextWindow).toBe(
      80,
    );
  });

  it("blocks sending images when the current model cannot see them", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    useSessionStore.setState({
      selectedSessionId: "s1",
      modelCapabilities: [
        {
          ref: "openai/gpt-4.1",
          reasoning: true,
          input: ["text"],
          thinkingLevels: ["off", "low"],
          contextWindow: 128000,
        },
      ],
      config: sampleConfig("off"),
    });

    expect(
      useSessionStore.getState().sendMessage("看图", [
        { mimeType: "image/png", data: "abc" },
      ]),
    ).toBe(false);
    expect(sendRun).not.toHaveBeenCalled();
    expect(useSessionStore.getState().error).toBe("当前模型不支持图片输入");
  });

  it("rolls back an optimistic steer bubble when the server rejects the interjection", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    useSessionStore.setState({
      selectedSessionId: "s1",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "running",
        runId: "r1",
        items: [
          {
            kind: "assistant",
            id: "a1",
            content: "working",
            streaming: true,
          },
        ],
      },
    });

    expect(useSessionStore.getState().sendMessage("change direction")).toBe(true);
    expect(
      useSessionStore.getState().run.queue.some((item) => item.content === "change direction"),
    ).toBe(true);
    expect(
      useSessionStore.getState().run.items.some((item) => item.kind === "user"),
    ).toBe(false);

    socketOnEvent?.({
      type: "interjection_rejected",
      runId: "r1",
      message: "当前没有可插话的运行",
    });

    const run = useSessionStore.getState().run;
    expect(run.status).toBe("running");
    expect(run.queue).toEqual([]);
    expect(run.items.some((item) => item.kind === "user")).toBe(false);
    expect(run.items.find((item) => item.kind === "assistant")).toMatchObject({
      content: "working",
      streaming: true,
    });
    expect(useSessionStore.getState().error).toMatch(/当前没有可插话的运行/);
    expect(useSessionStore.getState().interjectionStatus).toBe("插话未接受");
  });

  it("rolls back an optimistic follow-up bubble when the server rejects it", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    useSessionStore.setState({
      selectedSessionId: "s1",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "running",
        runId: "r1",
        items: [
          {
            kind: "assistant",
            id: "a1",
            content: "working",
            streaming: true,
          },
        ],
      },
    });

    expect(useSessionStore.getState().sendFollowUp("after this")).toBe(true);
    socketOnEvent?.({
      type: "interjection_rejected",
      runId: "r1",
      message: "当前没有可插话的运行",
    });

    expect(
      useSessionStore.getState().run.items.some((item) => item.kind === "user"),
    ).toBe(false);
    expect(useSessionStore.getState().run.queue).toEqual([]);
    expect(useSessionStore.getState().run.status).toBe("running");
  });

  it("keeps a successful interjection when a later one is rejected", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    useSessionStore.setState({
      selectedSessionId: "s1",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "running",
        runId: "r1",
        items: [
          {
            kind: "assistant",
            id: "a1",
            content: "working",
            streaming: true,
          },
        ],
      },
    });

    expect(useSessionStore.getState().sendFollowUp("accepted later")).toBe(true);
    socketOnEvent?.({
      type: "interjection_accepted",
      runId: "r1",
    });
    expect(useSessionStore.getState().sendFollowUp("rejected later")).toBe(true);
    socketOnEvent?.({
      type: "interjection_rejected",
      runId: "r1",
      message: "当前没有可插话的运行",
    });

    expect(useSessionStore.getState().run.queue.map((item) => item.content)).toEqual([
      "accepted later",
    ]);
    expect(
      useSessionStore.getState().run.items.some((item) => item.kind === "user"),
    ).toBe(false);
    expect(useSessionStore.getState().interjectionStatus).toBe("插话未接受");
  });

  it("rolls back the first of two pending interjections when that send is rejected", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    useSessionStore.setState({
      selectedSessionId: "s1",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "running",
        runId: "r1",
        items: [
          {
            kind: "assistant",
            id: "a1",
            content: "working",
            streaming: true,
          },
        ],
      },
    });

    expect(useSessionStore.getState().sendFollowUp("first queued")).toBe(true);
    expect(useSessionStore.getState().sendFollowUp("second queued")).toBe(true);
    socketOnEvent?.({
      type: "interjection_rejected",
      runId: "r1",
      message: "当前没有可插话的运行",
    });

    expect(useSessionStore.getState().run.queue.map((item) => item.content)).toEqual([
      "second queued",
    ]);
    expect(
      useSessionStore.getState().run.items.some((item) => item.kind === "user"),
    ).toBe(false);
  });

  it("does not revive a finished assistant caret when an interjection is rejected", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    useSessionStore.setState({
      selectedSessionId: "s1",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "running",
        runId: "r1",
        items: [
          {
            kind: "assistant",
            id: "a1",
            content: "need a tool",
            streaming: false,
          },
          {
            kind: "tool",
            id: "c1",
            toolCallId: "c1",
            name: "read_file",
            status: "running",
          },
        ],
      },
    });

    expect(useSessionStore.getState().sendMessage("during tool")).toBe(true);
    socketOnEvent?.({
      type: "interjection_rejected",
      runId: "r1",
      message: "当前没有可插话的运行",
    });

    expect(
      useSessionStore.getState().run.items.find((item) => item.kind === "assistant"),
    ).toMatchObject({
      content: "need a tool",
      streaming: false,
    });
  });

  it("drops a rejected optimistic bubble after the run has already ended", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    getSession.mockResolvedValue({
      id: "s1",
      messages: [
        { id: "u1", role: "user", content: "start", createdAt: "t" },
        { id: "a1", role: "assistant", content: "done", createdAt: "t" },
      ],
    });
    useSessionStore.setState({
      selectedSessionId: "s1",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "running",
        runId: "r1",
        items: [
          {
            kind: "assistant",
            id: "a1",
            content: "done",
            streaming: true,
          },
        ],
      },
    });

    expect(useSessionStore.getState().sendFollowUp("too late")).toBe(true);
    socketOnEvent?.({
      type: "run_end",
      runId: "r1",
      reason: "completed",
    });
    socketOnEvent?.({
      type: "interjection_rejected",
      runId: "r1",
      message: "当前没有可插话的运行",
    });

    await expect
      .poll(() =>
        useSessionStore
          .getState()
          .run.queue.some((item) => item.content === "too late"),
      )
      .toBe(false);
  });

  it("does not treat a live run error as an interjection rejection", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    useSessionStore.setState({
      selectedSessionId: "s1",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "running",
        runId: "r1",
        items: [
          {
            kind: "assistant",
            id: "a1",
            content: "working",
            streaming: true,
          },
        ],
      },
    });

    expect(useSessionStore.getState().sendFollowUp("keep me")).toBe(true);
    socketOnEvent?.({
      type: "error",
      runId: "r1",
      message: "当前模型不支持图片输入",
    });

    expect(
      useSessionStore
        .getState()
        .run.queue.some((item) => item.content === "keep me"),
    ).toBe(true);
  });

  it("keeps permission and error cards after reloading history at run end", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    getSession.mockResolvedValue({
      id: "s1",
      messages: [
        { id: "u1", role: "user", content: "read it", createdAt: "t" },
        {
          id: "t1",
          role: "tool",
          content: "Permission denied",
          createdAt: "t",
        },
        { id: "a1", role: "assistant", content: "DENIED", createdAt: "t" },
      ],
    });
    useSessionStore.setState({
      selectedSessionId: "s1",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "running",
        runId: "r1",
        items: [
          { kind: "user", id: "u1", content: "read it" },
          {
            kind: "permission",
            id: "p1",
            requestId: "p1",
            toolName: "read_file",
            status: "denied",
          },
          {
            kind: "tool",
            id: "c1",
            toolCallId: "c1",
            name: "read_file",
            status: "done",
            result: "Permission denied",
            isError: true,
          },
          { kind: "error", id: "e1", message: "model failed" },
          {
            kind: "assistant",
            id: "a1",
            content: "DENIED",
            streaming: false,
          },
        ],
      },
    });

    socketOnEvent?.({
      type: "run_end",
      runId: "r1",
      reason: "completed",
    });

    await expect
      .poll(() =>
        useSessionStore
          .getState()
          .run.items.some(
            (item) => item.kind === "permission" && item.status === "denied",
          ),
      )
      .toBe(true);
    expect(
      useSessionStore
        .getState()
        .run.items.some(
          (item) => item.kind === "error" && item.message === "model failed",
        ),
    ).toBe(true);
  });

  it("renames a session and refreshes the list", async () => {
    const { useSessionStore } = await import("./session-store.js");
    useSessionStore.setState({
      baseUrl: "http://127.0.0.1:9800",
      sessions: [
        {
          id: "s1",
          title: "old",
          createdAt: "t",
          updatedAt: "t",
        },
      ],
    });
    patchSession.mockResolvedValue({
      id: "s1",
      title: "new",
      createdAt: "t",
      updatedAt: "t2",
    });
    listSessions.mockResolvedValue([
      {
        id: "s1",
        title: "new",
        createdAt: "t",
        updatedAt: "t2",
      },
    ]);

    const ok = await useSessionStore.getState().renameSession("s1", "  new  ");
    expect(ok).toBe(true);
    expect(patchSession).toHaveBeenCalledWith(
      "http://127.0.0.1:9800",
      "s1",
      { title: "new" },
    );
    expect(useSessionStore.getState().sessions[0]?.title).toBe("new");
  });

  it("keeps the rename error when patch fails", async () => {
    const { useSessionStore } = await import("./session-store.js");
    useSessionStore.setState({ baseUrl: "http://127.0.0.1:9800" });
    patchSession.mockRejectedValue(new Error("patch session 500"));

    const ok = await useSessionStore.getState().renameSession("s1", "new");
    expect(ok).toBe(false);
    expect(useSessionStore.getState().error).toBe("patch session 500");
  });

  it("deletes a non-selected session and only refreshes the list", async () => {
    const { useSessionStore } = await import("./session-store.js");
    useSessionStore.setState({
      baseUrl: "http://127.0.0.1:9800",
      selectedSessionId: "s1",
      sessions: [
        { id: "s2", title: "drop", createdAt: "t", updatedAt: "t2" },
        { id: "s1", title: "keep", createdAt: "t", updatedAt: "t" },
      ],
    });
    deleteSessionApi.mockResolvedValue({ ok: true });
    listSessions.mockResolvedValue([
      { id: "s1", title: "keep", createdAt: "t", updatedAt: "t" },
    ]);

    const ok = await useSessionStore.getState().deleteSession("s2");
    expect(ok).toBe(true);
    expect(useSessionStore.getState().selectedSessionId).toBe("s1");
    expect(getSession).not.toHaveBeenCalled();
    expect(useSessionStore.getState().sessions.map((session) => session.id)).toEqual([
      "s1",
    ]);
  });

  it("selects the next remaining session after deleting the current one", async () => {
    const { useSessionStore } = await import("./session-store.js");
    useSessionStore.setState({
      baseUrl: "http://127.0.0.1:9800",
      selectedSessionId: "s1",
      sessions: [
        { id: "s1", title: "current", createdAt: "t", updatedAt: "t2" },
        { id: "s2", title: "next", createdAt: "t", updatedAt: "t" },
      ],
    });
    deleteSessionApi.mockResolvedValue({ ok: true });
    listSessions.mockResolvedValue([
      { id: "s2", title: "next", createdAt: "t", updatedAt: "t" },
    ]);
    getSession.mockResolvedValue({ id: "s2", messages: [] });

    const ok = await useSessionStore.getState().deleteSession("s1");
    expect(ok).toBe(true);
    expect(useSessionStore.getState().selectedSessionId).toBe("s2");
    expect(getSession).toHaveBeenCalledWith("http://127.0.0.1:9800", "s2");
  });

  it("clears selection after deleting the last remaining session", async () => {
    const { useSessionStore } = await import("./session-store.js");
    useSessionStore.setState({
      baseUrl: "http://127.0.0.1:9800",
      selectedSessionId: "s1",
      sessions: [{ id: "s1", title: "only", createdAt: "t", updatedAt: "t" }],
      sessionRuns: [
        {
          runId: "r1",
          traceId: "tr1",
          status: "completed",
          createdAt: "t",
        },
      ],
    });
    deleteSessionApi.mockResolvedValue({ ok: true });
    listSessions.mockResolvedValue([]);

    const ok = await useSessionStore.getState().deleteSession("s1");
    expect(ok).toBe(true);
    expect(useSessionStore.getState().selectedSessionId).toBeNull();
    expect(useSessionStore.getState().run.items).toEqual([]);
    expect(useSessionStore.getState().sessionRuns).toEqual([]);
  });

  it("keeps the session when delete is rejected as busy", async () => {
    const { useSessionStore } = await import("./session-store.js");
    useSessionStore.setState({
      baseUrl: "http://127.0.0.1:9800",
      selectedSessionId: "s1",
      sessions: [{ id: "s1", title: "busy", createdAt: "t", updatedAt: "t" }],
    });
    deleteSessionApi.mockRejectedValue(new Error("请先停止当前运行"));

    const ok = await useSessionStore.getState().deleteSession("s1");
    expect(ok).toBe(false);
    expect(useSessionStore.getState().error).toBe("请先停止当前运行");
    expect(useSessionStore.getState().selectedSessionId).toBe("s1");
    expect(useSessionStore.getState().sessions).toHaveLength(1);
  });

  it("sends continue after an error without adding a user bubble", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    useSessionStore.setState({
      selectedSessionId: "s1",
      thinkingLevel: "low",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "error",
        runId: "r1",
        items: [{ kind: "error", id: "e1", message: "model failed" }],
      },
    });

    expect(useSessionStore.getState().sendContinue()).toBe(true);
    expect(sendContinue).toHaveBeenCalledWith("s1", "low");
    expect(
      useSessionStore.getState().run.items.some((item) => item.kind === "user"),
    ).toBe(false);
    expect(useSessionStore.getState().run.status).toBe("running");
  });

  it("sends continue after a stopped run without adding a user bubble", async () => {
    const { useSessionStore } = await import("./session-store.js");
    await useSessionStore.getState().init();
    useSessionStore.setState({
      selectedSessionId: "s1",
      thinkingLevel: "low",
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "stopped",
        runId: "r1",
      },
    });

    expect(useSessionStore.getState().sendContinue()).toBe(true);
    expect(sendContinue).toHaveBeenCalledWith("s1", "low");
    expect(useSessionStore.getState().run.status).toBe("running");
  });

  it("inserts a compact notice after a successful manual compact", async () => {
    const { useSessionStore } = await import("./session-store.js");
    compactSessionApi.mockResolvedValue({
      compacted: true,
      message: "已压缩较早上下文，完整记录仍可回看",
    });
    useSessionStore.setState({
      baseUrl: "http://127.0.0.1:9800",
      selectedSessionId: "s1",
      compacting: false,
      compactLockedTurns: null,
      run: {
        ...emptyProjection(),
        sessionId: "s1",
        status: "completed",
        items: [
          { kind: "user", id: "u1", content: "1" },
          { kind: "user", id: "u2", content: "2" },
          { kind: "user", id: "u3", content: "3" },
          { kind: "user", id: "u4", content: "4" },
          { kind: "user", id: "u5", content: "5" },
        ],
      },
    });

    await expect(useSessionStore.getState().compactCurrentSession()).resolves.toBe(
      true,
    );
    expect(compactSessionApi).toHaveBeenCalledWith("http://127.0.0.1:9800", "s1");
    expect(
      useSessionStore.getState().run.items.some((item) => item.kind === "compact"),
    ).toBe(true);
  });

  it.each(["run-a", null])("keeps execution when reading another session (run %s)", async (runId) => {
    const { useSessionStore: store } = await import("./session-store");
    await store.getState().init();
    const run = { ...emptyProjection(), sessionId: "a", status: "running" as const, runId };
    store.setState({ selectedSessionId: "a", run });
    await store.getState().selectSession("b");
    expect(stopRun).not.toHaveBeenCalled();
    expect(store.getState().run).toBe(run);
    expect(store.getState().reading?.id).toBe("b");
    expect(store.getState().sendMessage("wrong target")).toBe(false);
    store.getState().returnToRun();
    expect(store.getState().reading).toBeNull();
    expect(store.getState().selectedSessionId).toBe("a");
  });

  it("ignores history arriving after a more recent selection", async () => {
    const { useSessionStore: store } = await import("./session-store");
    await store.getState().init();
    let finish!: () => void;
    getSession.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ id: "b", messages: [] });
    }));
    const first = store.getState().selectSession("b");
    await store.getState().selectSession("c");
    finish();
    await first;
    expect(store.getState().selectedSessionId).toBe("c");
  });

  it("recovers an unacknowledged send without replaying or replacing a newer draft", async () => {
    const { useSessionStore: store } = await import("./session-store");
    const { changeDraft, clearDraft, getDraft, restoreNext, deleteDraft } = await import("./drafts");
    await store.getState().init();
    const id = "before-run-start";
    store.setState({ selectedSessionId: id, run: emptyProjection() });
    changeDraft(id, "value", "original");
    expect(store.getState().sendMessage("original")).toBe(true);
    clearDraft(id);
    changeDraft(id, "value", "newer");
    disconnect();
    reconnect();
    await getSession.mock.results.at(-1)!.value;
    expect(store.getState().error).toContain("操作结果待确认");
    expect(sendRun).toHaveBeenCalledTimes(1);
    expect(getDraft(id).value).toBe("newer");
    restoreNext(id);
    expect(getDraft(id).value).toBe("original");
    deleteDraft(id);
  });

  it("returns false on dispatch failure so the composer keeps its input", async () => {
    const { useSessionStore: store } = await import("./session-store");
    await store.getState().init();
    store.setState({ selectedSessionId: "a", run: emptyProjection() });
    sendRun.mockImplementationOnce(() => { throw new Error("offline"); });
    expect(store.getState().sendMessage("retry")).toBe(false);
    expect(store.getState().error).toBe("offline");
    expect(store.getState().run.status).toBe("idle");
  });

  it("never approves from a read-only preview or submits twice", async () => {
    const { useSessionStore: store } = await import("./session-store");
    await store.getState().init();
    store.setState({
      selectedSessionId: "a",
      run: { ...emptyProjection(), status: "running", sessionId: "a", runId: "run",
        items: [{kind:"permission",id:"p",requestId:"p",toolName:"read_file",status:"pending"}] },
    });
    await store.getState().selectSession("b");
    store.getState().respondPermission("p", true);
    expect(permission).not.toHaveBeenCalled();
    store.getState().returnToRun();
    store.getState().respondPermission("wrong", true);
    store.getState().respondPermission("p", true);
    store.getState().respondPermission("p", true);
    expect(permission).toHaveBeenCalledTimes(1);
  });
});
