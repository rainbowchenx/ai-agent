import type {
  AppConfig,
  GetRunTraceResponse,
  ImageAttachment,
  ModelCapability,
  ListSessionRunsResponse,
  DiffReportView,
  EvidenceRef,
  SessionPreviewResponse,
  SessionSummary,
  ThinkingLevel,
} from "@agent2026/shared";
import { create } from "zustand";
import {
  bindSessionWorkspace,
  compactSession,
  createSession,
  deleteSession as deleteSessionRequest,
  fetchConfig,
  fetchHealth,
  fetchModels,
  getRunTrace,
  getServerAuth,
  fetchSessionPreview,
  getSession,
  listSessionRuns,
  listSessions,
  patchSession,
  putConfig,
  setApiAuthToken,
  stopRun,
} from "@/lib/api";
import {
  clampThinkingLevel,
  resolveThinkingLevel,
} from "@/lib/thinking-level";
import {
  findModelCapability,
  modelSupportsImages,
} from "@/lib/model-capability";
import { isLiveTraceSelection } from "@/lib/trace-view";
import {
  appendQueueItem,
  appendUserMessage,
  applyRunEvent,
  confirmQueueItem,
  emptyProjection,
  isPendingQueueId,
  markRunDisconnected,
  projectionFromMessages,
  resolveAskUserLocally,
  resolvePermissionLocally,
  rollbackOptimisticQueueItem,
  shouldApplyRunEvent,
  type RunProjection,
} from "@/lib/apply-run-event";
import { RunSocket } from "@/lib/ws-client";

type SessionRunSummary = ListSessionRunsResponse["runs"][number];

type SessionStore = {
  baseUrl: string;
  health: string;
  config: AppConfig | null;
  sessions: SessionSummary[];
  selectedSessionId: string | null;
  thinkingLevel: ThinkingLevel;
  modelCapabilities: ModelCapability[];
  run: RunProjection;
  tracePanelOpen: boolean;
  selectedTraceRunId: string | null;
  sessionRuns: SessionRunSummary[];
  sessionRunsError: string | null;
  historicalTrace: GetRunTraceResponse | null;
  historicalTraceLoading: boolean;
  historicalTraceError: string | null;
  ready: boolean;
  error: string | null;
  init: () => Promise<void>;
  refreshSessions: () => Promise<void>;
  refreshSessionRuns: () => Promise<void>;
  loadConfig: (options?: { syncThinkingLevel?: boolean }) => Promise<void>;
  loadModels: () => Promise<void>;
  saveProviderSettings: (input: {
    apiBaseUrl: string;
    model: string;
    providerId?: string;
  }) => Promise<void>;
  setDefaultModel: (modelRef: string) => Promise<void>;
  createAndSelect: (title?: string) => Promise<boolean>;
  selectSession: (id: string) => Promise<void>;
  renameSession: (id: string, title: string) => Promise<boolean>;
  pinSession: (id: string, pinned: boolean) => Promise<boolean>;
  archiveSession: (id: string, archived: boolean) => Promise<boolean>;
  exportSession: (id: string) => Promise<boolean>;
  deleteSession: (id: string) => Promise<boolean>;
  setThinkingLevel: (level: ThinkingLevel) => void;
  sendMessage: (content: string, images?: ImageAttachment[]) => boolean;
  sendFollowUp: (content: string, images?: ImageAttachment[]) => boolean;
  withdrawQueued: (itemId: string) => boolean;
  sendContinue: () => boolean;
  compactCurrentSession: () => Promise<boolean>;
  compacting: boolean;
  compactLockedTurns: number | null;
  stopCurrentRun: () => Promise<void>;
  respondPermission: (
    requestId: string,
    allow: boolean,
    scope?: "once" | "session",
  ) => void;
  answerAskUser: (requestId: string, answer: string) => void;
  setTracePanelOpen: (open: boolean) => void;
  selectTraceRun: (runId: string | null) => Promise<void>;
  injectDemoTool: () => void;
  bindSelectedWorkspace: () => Promise<boolean>;
  report: DiffReportView | null;
  evidence: EvidenceRef[];
  preview: SessionPreviewResponse | null;
  openEvidencePreview: (sourceId: string) => Promise<void>;
  closeEvidencePreview: () => void;
  mainView: "chat" | "result";
  setMainView: (view: "chat" | "result") => void;
  interjectionStatus: string | null;
  interrupt: import("@agent2026/shared").SessionInterruptRecord | null;
  confirmInterruptContinue: () => void;
};

let socket: RunSocket | null = null;
const pendingInterjections: Array<{ id: string; restoreStreaming: boolean }> =
  [];

function lastAssistantWasStreaming(run: RunProjection): boolean {
  for (let i = run.items.length - 1; i >= 0; i -= 1) {
    const item = run.items[i];
    if (item?.kind === "assistant") {
      return item.streaming;
    }
  }
  return false;
}

async function reloadSessionHistoryAfterRun(
  get: () => SessionStore,
  set: (
    partial:
      | Partial<SessionStore>
      | ((state: SessionStore) => Partial<SessionStore>),
  ) => void,
): Promise<void> {
  const { baseUrl, selectedSessionId, run } = get();
  if (!baseUrl || !selectedSessionId) {
    pendingInterjections.length = 0;
    return;
  }
  try {
    const session = await getSession(baseUrl, selectedSessionId);
    const current = get();
    if (
      current.selectedSessionId !== selectedSessionId ||
      current.run.runId !== run.runId
    ) {
      return;
    }
    const history = projectionFromMessages(selectedSessionId, session.messages);
    const liveOnly = current.run.items.filter(
      (item) =>
        item.kind === "permission" ||
        item.kind === "ask_user" ||
        item.kind === "error" ||
        item.kind === "compact",
    );
    set({
      run: {
        ...history,
        items: [...history.items, ...liveOnly],
        runId: current.run.runId,
        traceId: current.run.traceId,
        status: current.run.status,
        traceNodes: current.run.traceNodes,
        runUsage: current.run.runUsage,
        taskOutcome: current.run.taskOutcome,
        taskDetail: current.run.taskDetail,
      },
      report: session.report ?? null,
      evidence: session.evidence ?? [],
      mainView: session.report ? "result" : current.mainView,
      interrupt: session.interrupt ?? null,
    });
  } catch {
    // Keep the live projection if history reload fails.
  } finally {
    pendingInterjections.length = 0;
  }
}

function clearHistoricalTraceState(): Pick<
  SessionStore,
  "historicalTrace" | "historicalTraceLoading" | "historicalTraceError"
> {
  return {
    historicalTrace: null,
    historicalTraceLoading: false,
    historicalTraceError: null,
  };
}

async function loadHistoricalTrace(
  get: () => SessionStore,
  set: (
    partial:
      | Partial<SessionStore>
      | ((state: SessionStore) => Partial<SessionStore>),
  ) => void,
  runId: string,
): Promise<void> {
  const { baseUrl } = get();
  if (!baseUrl) {
    return;
  }

  set({
    historicalTrace: null,
    historicalTraceLoading: true,
    historicalTraceError: null,
  });

  try {
    const historicalTrace = await getRunTrace(baseUrl, runId);
    const current = get();
    if (current.selectedTraceRunId !== runId) {
      return;
    }
    set({
      historicalTrace,
      historicalTraceLoading: false,
      historicalTraceError: null,
    });
  } catch (err) {
    const current = get();
    if (current.selectedTraceRunId !== runId) {
      return;
    }
    set({
      historicalTrace: null,
      historicalTraceLoading: false,
      historicalTraceError: err instanceof Error ? err.message : String(err),
    });
  }
}

export const useSessionStore = create<SessionStore>((set, get) => ({
  baseUrl: "",
  health: "checking…",
  config: null,
  sessions: [],
  selectedSessionId: null,
  thinkingLevel: "off",
  modelCapabilities: [],
  run: emptyProjection(),
  tracePanelOpen: false,
  selectedTraceRunId: null,
  sessionRuns: [],
  sessionRunsError: null,
  historicalTrace: null,
  historicalTraceLoading: false,
  historicalTraceError: null,
  compacting: false,
  compactLockedTurns: null,
  ready: false,
  error: null,
  report: null,
  evidence: [],
  preview: null,
  mainView: "chat",
  interjectionStatus: null,
  interrupt: null,

  init: async () => {
    try {
      const auth = await getServerAuth();
      setApiAuthToken(auth.token);
      set({ baseUrl: auth.baseUrl });
      socket?.close();
      pendingInterjections.length = 0;
      socket = new RunSocket(
        () => get().baseUrl,
        (event) => {
          const { selectedSessionId, run } = get();
          if (
            event.type === "interjection_accepted" &&
            pendingInterjections.length > 0 &&
            selectedSessionId &&
            run.sessionId === selectedSessionId &&
            (run.runId === null || event.runId === run.runId)
          ) {
            const pending = pendingInterjections.shift();
            set({
              run:
                pending && event.itemId && event.kind
                  ? confirmQueueItem(run, pending.id, event.itemId, event.kind)
                  : run,
              interjectionStatus: "插话已接受",
            });
            return;
          }
          if (
            event.type === "interjection_rejected" &&
            pendingInterjections.length > 0 &&
            selectedSessionId &&
            run.sessionId === selectedSessionId &&
            (run.runId === null || event.runId === run.runId)
          ) {
            const pending = pendingInterjections.shift();
            set({
              run: rollbackOptimisticQueueItem(
                run,
                pending?.id ?? "",
                pending?.restoreStreaming ?? false,
              ),
              error: event.message,
              interjectionStatus: "插话未接受",
            });
            return;
          }
          if (!shouldApplyRunEvent(run, event, selectedSessionId)) {
            return;
          }
          set((state) => ({ run: applyRunEvent(state.run, event) }));
          if (event.type === "run_end") {
            void get().refreshSessions();
            void get().refreshSessionRuns();
            void reloadSessionHistoryAfterRun(get, set);
          }
        },
        () => {
          set((state) => ({ run: markRunDisconnected(state.run) }));
        },
        () => auth.token,
        () => {
          const selectedSessionId = get().selectedSessionId;
          if (selectedSessionId) {
            void get().selectSession(selectedSessionId);
          }
        },
      );
      socket.connect();
      try {
        const health = await fetchHealth(auth.baseUrl);
        set({ health: health.ok ? `ok (${health.version})` : "unhealthy" });
      } catch (err) {
        set({
          health: err instanceof Error ? err.message : String(err),
        });
      }
      await get().refreshSessions();
      await get().loadConfig({ syncThinkingLevel: true });
      set({ ready: true, error: null });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
        ready: true,
      });
    }
  },

  refreshSessions: async () => {
    const { baseUrl } = get();
    if (!baseUrl) {
      return;
    }
    const sessions = await listSessions(baseUrl);
    set({ sessions });
  },

  refreshSessionRuns: async () => {
    const { baseUrl, selectedSessionId, run } = get();
    if (!baseUrl || !selectedSessionId) {
      set({ sessionRuns: [], sessionRunsError: null });
      return;
    }
    try {
      const response = await listSessionRuns(baseUrl, selectedSessionId);
      set({ sessionRuns: response.runs, sessionRunsError: null });
      const liveId = run.runId;
      const { selectedTraceRunId } = get();
      if (!liveId && selectedTraceRunId === null && response.runs[0]) {
        await get().selectTraceRun(response.runs[0].runId);
      }
    } catch (err) {
      set({
        sessionRunsError:
          err instanceof Error ? err.message : "无法加载运行列表",
      });
    }
  },

  loadConfig: async (options) => {
    const { baseUrl } = get();
    if (!baseUrl) {
      return;
    }
    try {
      const config = await fetchConfig(baseUrl);
      const syncThinkingLevel =
        options?.syncThinkingLevel === true || get().config === null;
      set({
        config,
        error: null,
        ...(syncThinkingLevel
          ? {
              thinkingLevel: resolveThinkingLevel(
                config.agents.default.thinkingLevel,
              ),
            }
          : {}),
      });
      await get().loadModels();
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  loadModels: async () => {
    const { baseUrl } = get();
    if (!baseUrl) {
      return;
    }
    try {
      const response = await fetchModels(baseUrl);
      const capability = findModelCapability(
        response.models,
        get().config?.agents.default.model,
      );
      set({
        modelCapabilities: response.models,
        ...(capability
          ? {
              thinkingLevel: clampThinkingLevel(
                get().thinkingLevel,
                capability.thinkingLevels,
              ),
            }
          : {}),
      });
    } catch {
      // Keep the current controls; send still goes through server validation.
    }
  },

  saveProviderSettings: async ({ apiBaseUrl, model, providerId }) => {
    const { baseUrl, config } = get();
    if (!baseUrl) {
      throw new Error("Server base URL 未就绪");
    }
    const current = config ?? (await fetchConfig(baseUrl));
    const id = providerId ?? current.providers.default ?? "openai";
    const previous = current.providers.entries[id];
    const apiKeyEnv =
      previous && "apiKeyEnv" in previous
        ? previous.apiKeyEnv
        : "OPENAI_API_KEY";
    const previousModels =
      previous && "models" in previous && previous.models
        ? previous.models
        : [];
    const models = previousModels.includes(model)
      ? previousModels
      : [...previousModels, model];

    const next: AppConfig = {
      ...current,
      providers: {
        ...current.providers,
        default: id,
        entries: {
          ...current.providers.entries,
          [id]: {
            type: "openai_compatible",
            baseUrl: apiBaseUrl,
            apiKeyEnv,
            models,
          },
        },
      },
      agents: {
        ...current.agents,
        default: {
          ...current.agents.default,
          model: `${id}/${model}`,
        },
      },
    };

    const saved = await putConfig(baseUrl, next);
    set({ config: saved, error: null });
    await get().loadModels();
  },

  setDefaultModel: async (modelRef) => {
    const { baseUrl, config } = get();
    if (!baseUrl) {
      set({ error: "Server base URL 未就绪" });
      return;
    }
    const trimmed = modelRef.trim();
    if (!trimmed) {
      set({ error: "模型不能为空" });
      return;
    }
    try {
      const current = config ?? (await fetchConfig(baseUrl));
      if (current.agents.default.model === trimmed) {
        return;
      }

      const slash = trimmed.indexOf("/");
      const providerId = slash >= 0 ? trimmed.slice(0, slash) : trimmed;
      if (!current.providers.entries[providerId]) {
        set({ error: `未知 Provider：${providerId}` });
        return;
      }

      const next: AppConfig = {
        ...current,
        providers: {
          ...current.providers,
          default: providerId,
        },
        agents: {
          ...current.agents,
          default: {
            ...current.agents.default,
            model: trimmed,
          },
        },
      };

      const saved = await putConfig(baseUrl, next);
      set({ config: saved, error: null });
      await get().loadModels();
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  createAndSelect: async (title) => {
    try {
      const { baseUrl } = get();
      if (!baseUrl) {
        throw new Error("Server base URL 未就绪，请打开「设置」查看 health");
      }
      const created = await createSession(baseUrl, title);
      await get().refreshSessions();
      await get().selectSession(created.id);
      set({ error: null });
      return true;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  renameSession: async (id, title) => {
    try {
      const { baseUrl } = get();
      if (!baseUrl) {
        throw new Error("Server base URL 未就绪，请打开「设置」查看 health");
      }
      await patchSession(baseUrl, id, { title: title.trim() });
      await get().refreshSessions();
      set({ error: null });
      return true;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  pinSession: async (id, pinned) => {
    try {
      const { baseUrl } = get();
      if (!baseUrl) {
        throw new Error("Server base URL 未就绪，请打开「设置」查看 health");
      }
      await patchSession(baseUrl, id, { pinned });
      await get().refreshSessions();
      set({ error: null });
      return true;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  archiveSession: async (id, archived) => {
    try {
      const { baseUrl, selectedSessionId, run } = get();
      if (!baseUrl) {
        throw new Error("Server base URL 未就绪，请打开「设置」查看 health");
      }
      if (archived && run.status === "running" && (run.sessionId ?? selectedSessionId) === id) {
        throw new Error("请先停止当前运行");
      }
      await patchSession(baseUrl, id, { archived });
      await get().refreshSessions();
      if (archived && selectedSessionId === id) {
        const next = get().sessions.find((session) => !session.archived);
        if (next) {
          await get().selectSession(next.id);
        } else {
          pendingInterjections.length = 0;
          set({
            selectedSessionId: null,
            run: emptyProjection(),
            selectedTraceRunId: null,
            sessionRuns: [],
            sessionRunsError: null,
            ...clearHistoricalTraceState(),
          });
        }
      }
      set({ error: null });
      return true;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  exportSession: async (id) => {
    try {
      const { baseUrl } = get();
      if (!baseUrl) {
        throw new Error("Server base URL 未就绪，请打开「设置」查看 health");
      }
      const session = await getSession(baseUrl, id);
      const { sessionToMarkdown } = await import("@/lib/session-export");
      const markdown = sessionToMarkdown(session);
      const fileName = `${(session.title || "session").replace(/[\\/:*?"<>|]/g, "_")}.md`;
      const saved = await window.agentDesktop.saveReportFile(fileName, markdown);
      set({ error: saved ? null : get().error });
      return saved;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  deleteSession: async (id) => {
    try {
      const { baseUrl, selectedSessionId } = get();
      if (!baseUrl) {
        throw new Error("Server base URL 未就绪，请打开「设置」查看 health");
      }
      await deleteSessionRequest(baseUrl, id);
      await get().refreshSessions();
      if (selectedSessionId !== id) {
        set({ error: null });
        return true;
      }
      const next =
        get().sessions.find((session) => !session.archived) ?? get().sessions[0];
      if (next) {
        await get().selectSession(next.id);
        return true;
      }
      pendingInterjections.length = 0;
      set({
        selectedSessionId: null,
        run: emptyProjection(),
        selectedTraceRunId: null,
        sessionRuns: [],
        sessionRunsError: null,
        ...clearHistoricalTraceState(),
        error: null,
      });
      return true;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  selectSession: async (id) => {
    pendingInterjections.length = 0;
    try {
      const { baseUrl, selectedSessionId, run } = get();
      if (
        selectedSessionId &&
        selectedSessionId !== id &&
        run.status === "running" &&
        run.runId
      ) {
        try {
          await stopRun(baseUrl, run.runId);
        } catch {
          // Best-effort: still switch session even if stop fails.
        }
      }
      const session = await getSession(baseUrl, id);
      set({
        selectedSessionId: id,
        run: projectionFromMessages(id, session.messages),
        selectedTraceRunId: null,
        sessionRuns: [],
        compactLockedTurns: null,
        compacting: false,
        report: session.report ?? null,
        evidence: session.evidence ?? [],
        preview: null,
        mainView: session.report ? "result" : "chat",
        interjectionStatus: null,
        interrupt: session.interrupt ?? null,
        ...clearHistoricalTraceState(),
        error: null,
      });
      await get().refreshSessionRuns();
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  setThinkingLevel: (level) => {
    const capability = findModelCapability(
      get().modelCapabilities,
      get().config?.agents.default.model,
    );
    set({
      thinkingLevel: clampThinkingLevel(level, capability?.thinkingLevels),
    });
  },

  sendMessage: (content, images) => {
    const trimmed = content.trim();
    const { selectedSessionId, run: previousRun, thinkingLevel } = get();
    if ((!trimmed && (!images || images.length === 0)) || !selectedSessionId || !socket) {
      return false;
    }
    if (
      images &&
      images.length > 0 &&
      !modelSupportsImages(
        findModelCapability(
          get().modelCapabilities,
          get().config?.agents.default.model,
        ),
      )
    ) {
      set({ error: "当前模型不支持图片输入" });
      return false;
    }
    if (previousRun.status === "running") {
      if (!previousRun.runId) {
        return false;
      }
      const userId = `pending:${crypto.randomUUID()}`;
      pendingInterjections.push({
        id: userId,
        restoreStreaming: lastAssistantWasStreaming(previousRun),
      });
      set((state) => ({
        run: appendQueueItem(state.run, {
          id: userId,
          kind: "steer",
          content: trimmed,
          ...(images && images.length > 0 ? { images } : {}),
        }),
        error: null,
      }));
      try {
        socket.sendSteer(selectedSessionId, previousRun.runId, trimmed, images);
      } catch (err) {
        pendingInterjections.pop();
        set({
          run: previousRun,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }
    set((state) => ({
      run: {
        ...appendUserMessage(state.run, trimmed, crypto.randomUUID(), images),
        status: "running",
        runId: null,
        traceId: null,
        lastSeq: undefined,
      },
      error: null,
    }));
    try {
      socket.sendRun(selectedSessionId, trimmed, { images, thinkingLevel });
    } catch (err) {
      set({
        run: previousRun,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return true;
  },

  confirmInterruptContinue: () => {
    set({ interrupt: null });
  },

  sendContinue: () => {
    const { selectedSessionId, run: previousRun, thinkingLevel, sessionRuns, interrupt } =
      get();
    if (interrupt) {
      return false;
    }
    const lastContinuable =
      previousRun.status === "error" ||
      previousRun.status === "stopped" ||
      (previousRun.status === "idle" &&
        (sessionRuns[0]?.status === "error" ||
          sessionRuns[0]?.status === "stopped"));
    if (
      !selectedSessionId ||
      !socket ||
      previousRun.status === "running" ||
      get().compacting ||
      !lastContinuable
    ) {
      return false;
    }
    set((state) => ({
      run: {
        ...state.run,
        status: "running",
        runId: null,
        traceId: null,
        lastSeq: undefined,
      },
      error: null,
    }));
    try {
      socket.sendContinue(selectedSessionId, thinkingLevel);
    } catch (err) {
      set({
        run: previousRun,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return true;
  },

  compactCurrentSession: async () => {
    const { selectedSessionId, run, baseUrl, compacting } = get();
    if (
      !selectedSessionId ||
      !baseUrl ||
      compacting ||
      run.status === "running"
    ) {
      return false;
    }
    set({ compacting: true, error: null });
    try {
      const result = await compactSession(baseUrl, selectedSessionId);
      const userTurnCount = get().run.items.filter(
        (item) => item.kind === "user",
      ).length;
      if (!result.compacted) {
        set({ compacting: false, compactLockedTurns: userTurnCount });
        return true;
      }
      set((state) => ({
        compacting: false,
        compactLockedTurns: null,
        run: {
          ...state.run,
          items: [
            ...state.run.items,
            {
              kind: "compact",
              id: `compact-${selectedSessionId}-${state.run.items.length}`,
              message:
                result.message ?? "已压缩较早上下文，完整记录仍可回看",
            },
          ],
        },
      }));
      return true;
    } catch (err) {
      set({
        compacting: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  sendFollowUp: (content, images) => {
    const trimmed = content.trim();
    const { selectedSessionId, run: previousRun } = get();
    if (
      (!trimmed && (!images || images.length === 0)) ||
      !selectedSessionId ||
      !socket ||
      previousRun.status !== "running" ||
      !previousRun.runId
    ) {
      return false;
    }
    if (
      images &&
      images.length > 0 &&
      !modelSupportsImages(
        findModelCapability(
          get().modelCapabilities,
          get().config?.agents.default.model,
        ),
      )
    ) {
      set({ error: "当前模型不支持图片输入" });
      return false;
    }
    const userId = `pending:${crypto.randomUUID()}`;
    pendingInterjections.push({
      id: userId,
      restoreStreaming: lastAssistantWasStreaming(previousRun),
    });
    set((state) => ({
      run: appendQueueItem(state.run, {
        id: userId,
        kind: "follow_up",
        content: trimmed,
        ...(images && images.length > 0 ? { images } : {}),
      }),
      error: null,
    }));
    try {
      socket.sendFollowUp(selectedSessionId, previousRun.runId, trimmed, images);
    } catch (err) {
      pendingInterjections.pop();
      set({
        run: previousRun,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return true;
  },

  withdrawQueued: (itemId) => {
    const { selectedSessionId, run } = get();
    if (
      !selectedSessionId ||
      !socket ||
      run.status !== "running" ||
      !run.runId ||
      isPendingQueueId(itemId) ||
      !run.queue.some((item) => item.id === itemId)
    ) {
      return false;
    }
    try {
      socket.sendQueueWithdraw(selectedSessionId, run.runId, itemId);
      set({ error: null });
      return true;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  stopCurrentRun: async () => {
    const { baseUrl, run } = get();
    if (run.status !== "running" || !run.runId) {
      return;
    }
    try {
      await stopRun(baseUrl, run.runId);
      set({ error: null });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  respondPermission: (requestId, allow, scope) => {
    if (!socket) {
      return;
    }
    socket.sendPermissionResponse(requestId, allow, scope);
    set((state) => ({
      run: resolvePermissionLocally(
        state.run,
        requestId,
        !allow ? "denied" : scope === "session" ? "session_allowed" : "allowed",
      ),
    }));
  },

  answerAskUser: (requestId, answer) => {
    if (!socket) {
      return;
    }
    socket.sendUserAnswer(requestId, answer);
    set((state) => ({
      run: resolveAskUserLocally(state.run, requestId, answer),
    }));
  },

  setTracePanelOpen: (open) => {
    set({ tracePanelOpen: open });
  },

  selectTraceRun: async (runId) => {
    const { run } = get();
    set({ selectedTraceRunId: runId });

    if (isLiveTraceSelection(runId, run.runId)) {
      set(clearHistoricalTraceState());
      return;
    }

    if (!runId) {
      return;
    }

    await loadHistoricalTrace(get, set, runId);
  },

  bindSelectedWorkspace: async () => {
    try {
      const { baseUrl, selectedSessionId } = get();
      if (!baseUrl || !selectedSessionId) {
        throw new Error("请先选择会话");
      }
      const picked = await window.agentDesktop.pickWorkspaceDirectory();
      if (!picked) {
        return false;
      }
      await bindSessionWorkspace(baseUrl, selectedSessionId, picked);
      await get().refreshSessions();
      set({ error: null });
      return true;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  openEvidencePreview: async (sourceId) => {
    const { baseUrl, selectedSessionId } = get();
    if (!baseUrl || !selectedSessionId) {
      return;
    }
    try {
      const preview = await fetchSessionPreview(
        baseUrl,
        selectedSessionId,
        sourceId,
      );
      set({ preview, error: null });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  closeEvidencePreview: () => {
    set({ preview: null });
  },

  setMainView: (view) => {
    set({ mainView: view });
  },

  injectDemoTool: () => {
    const runId = get().run.runId ?? "demo-run";
    set((state) => {
      let next = applyRunEvent(state.run, {
        type: "tool_start",
        runId,
        toolCallId: "demo-read-file",
        name: "read_file",
        arguments: { path: "README.md" },
      });
      next = applyRunEvent(next, {
        type: "tool_end",
        runId,
        toolCallId: "demo-read-file",
        name: "read_file",
        result: "# demo\nplaceholder tool card (no model call)",
      });
      return { run: next };
    });
  },
}));
