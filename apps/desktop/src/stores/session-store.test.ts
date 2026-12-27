import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig, RunEvent } from "@agent2026/shared";
import { emptyProjection } from "@/lib/apply-run-event";

const fetchConfig = vi.fn();
const fetchHealth = vi.fn();
const getServerBaseUrl = vi.fn();
const listSessions = vi.fn();
const listSessionRuns = vi.fn();
const getSession = vi.fn();

vi.mock("@/lib/api", () => ({
  createSession: vi.fn(),
  fetchConfig: (...args: unknown[]) => fetchConfig(...args),
  fetchHealth: (...args: unknown[]) => fetchHealth(...args),
  getRunTrace: vi.fn(),
  getServerBaseUrl: (...args: unknown[]) => getServerBaseUrl(...args),
  getSession: (...args: unknown[]) => getSession(...args),
  listSessionRuns: (...args: unknown[]) => listSessionRuns(...args),
  listSessions: (...args: unknown[]) => listSessions(...args),
  putConfig: vi.fn(),
  stopRun: vi.fn(),
}));

let socketOnEvent: ((event: RunEvent) => void) | undefined;
const sendSteer = vi.fn();
const sendFollowUp = vi.fn();
const sendRun = vi.fn();

vi.mock("@/lib/ws-client", () => ({
  RunSocket: class {
    constructor(
      _getBaseUrl: () => string,
      onEvent: (event: RunEvent) => void,
    ) {
      socketOnEvent = onEvent;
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
    sendPermissionResponse(): void {}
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
    permissions: { mode: "default", allowlist: [] },
    a2a: { enabled: false },
  };
}

describe("session store", () => {
  beforeEach(() => {
    fetchConfig.mockReset();
    fetchHealth.mockReset();
    getServerBaseUrl.mockReset();
    listSessions.mockReset();
    listSessionRuns.mockReset();
    getSession.mockReset();
    getSession.mockResolvedValue({ id: "s1", messages: [] });
    sendSteer.mockReset();
    sendFollowUp.mockReset();
    sendRun.mockReset();
    socketOnEvent = undefined;
    fetchHealth.mockResolvedValue({ ok: true, version: "test" });
    getServerBaseUrl.mockResolvedValue("http://127.0.0.1:9800");
    listSessions.mockResolvedValue([]);
    listSessionRuns.mockResolvedValue({ runs: [] });
    fetchConfig.mockResolvedValue(sampleConfig("low"));
  });

  afterEach(async () => {
    const { useSessionStore } = await import("./session-store.js");
    useSessionStore.setState({
      baseUrl: "",
      config: null,
      thinkingLevel: "off",
      selectedSessionId: null,
      run: emptyProjection(),
      ready: false,
      error: null,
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
      useSessionStore.getState().run.items.some((item) => item.kind === "user"),
    ).toBe(true);

    socketOnEvent?.({
      type: "interjection_rejected",
      runId: "r1",
      message: "当前没有可插话的运行",
    });

    const run = useSessionStore.getState().run;
    expect(run.status).toBe("running");
    expect(run.items.some((item) => item.kind === "user")).toBe(false);
    expect(run.items.find((item) => item.kind === "assistant")).toMatchObject({
      content: "working",
      streaming: true,
    });
    expect(useSessionStore.getState().error).toMatch(/当前没有可插话的运行/);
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

    const users = useSessionStore
      .getState()
      .run.items.filter((item) => item.kind === "user")
      .map((item) => (item.kind === "user" ? item.content : ""));
    expect(users).toEqual(["accepted later"]);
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

    const users = useSessionStore
      .getState()
      .run.items.filter((item) => item.kind === "user")
      .map((item) => (item.kind === "user" ? item.content : ""));
    expect(users).toEqual(["second queued"]);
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
          .run.items.some(
            (item) => item.kind === "user" && item.content === "too late",
          ),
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
        .run.items.some(
          (item) => item.kind === "user" && item.content === "keep me",
        ),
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
});
