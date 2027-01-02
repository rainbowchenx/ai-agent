import { deleteDraft, getDraft, moveNewDraft, recoverDraft, type Draft } from "./drafts";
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
  answerPackageConfirm,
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
  mergeRunHistory,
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
  reading: { id: string; items: RunProjection["items"] } | null;
  creating: boolean;
  returnToRun: () => void;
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
  showPackageConfirm: (input: {
    requestId: string;
    title: string;
    message: string;
  }) => void;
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
let awaitingStart: { owner: string; draft: Draft } | null = null;
let navigation = 0;
let evidenceRequest = 0;
const pendingInterjections: Array<{ id: string; restoreStreaming: boolean; draft: Draft }> =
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
      current.run.runId !== run.runId || current.run.status === "running"
    ) {
      return;
    }
    const history = projectionFromMessages(selectedSessionId, session.messages);
    set({
      run: {
        ...history,
        items: mergeRunHistory(history.items, current.run.items),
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
      mainView: session.report ? (current.report?.version === session.report.version ? current.mainView : "result") : "chat",
      interrupt: session.interrupt ?? null,
    });
  } catch {
    // Keep the live projection if history reload fails.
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
  reading: null,
  creating: false,
  returnToRun: () => {
    navigation++;
    set({ reading: null });
  },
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
      awaitingStart = null;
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
            if (pending) recoverDraft(selectedSessionId, pending.draft);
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
          if (event.type === "run_start" || event.type === "run_end") awaitingStart = null;
          set((state) => ({ run: applyRunEvent(state.run, event) }));
          if (event.type === "run_end") {
            pendingInterjections.length = 0;
            void get().refreshSessions().catch(() => set({ error: "会话列表刷新失败，请稍后重试。" }));
            void get().refreshSessionRuns();
            void reloadSessionHistoryAfterRun(get, set);
          }
        },
        () => {
          if (awaitingStart) {
            recoverDraft(awaitingStart.owner, awaitingStart.draft);
            awaitingStart = null;
          }
          const unknown = pendingInterjections.splice(0);
          const owner = get().selectedSessionId;
          if (owner) for (const request of unknown) recoverDraft(owner, request.draft);
          set((state) => ({
            run: markRunDisconnected(state.run),
            error: state.run.status === "running" ? "连接中断，操作结果待确认。恢复连接后请先核对记录。" : state.error,
          }));
        },
        () => auth.token,
        () => {
          // Refresh the owner without navigating away from a read-only preview,
          // clearing the uncertainty notice or replaying a request.
          if (!get().selectedSessionId || get().run.status === "running") return;
          void reloadSessionHistoryAfterRun(get, set);
          void get().refreshSessionRuns();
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
      if (get().selectedSessionId !== selectedSessionId || get().run.runId !== run.runId) return;
      set({ sessionRuns: response.runs, sessionRunsError: null });
      const liveId = run.runId;
      const { selectedTraceRunId } = get();
      if (!liveId && selectedTraceRunId === null && response.runs[0]) {
        await get().selectTraceRun(response.runs[0].runId);
      }
    } catch (err) {
      if (get().selectedSessionId !== selectedSessionId) return;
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
    if (get().creating) return false;
    if (get().run.status === "running") {
      set({ error: "当前任务仍在运行，可先查阅历史，结束后再新建。" });
      return false;
    }
    const token = ++navigation;
    set({ creating: true });
    try {
      const { baseUrl } = get();
      if (!baseUrl) {
        throw new Error("Server base URL 未就绪，请打开「设置」查看 health");
      }
      const created = await createSession(baseUrl, title);
      await get().refreshSessions();
      if (token !== navigation || get().run.status === "running") return false;
      await get().selectSession(created.id);
      if (get().selectedSessionId !== created.id) return false;
      moveNewDraft(created.id);
      return true;
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      set({ creating: false });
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
      if (archived && get().selectedSessionId === id) {
        const next = get().sessions.find((session) => !session.archived);
        if (next) {
          await get().selectSession(next.id);
        } else {
          pendingInterjections.length = 0;
          set({
            selectedSessionId: null, report: null, evidence: [], preview: null, mainView: "chat", interrupt: null,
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
      if (get().run.status === "running" && get().selectedSessionId === id) {
        throw new Error("运行中的会话不能删除");
      }
      await deleteSessionRequest(baseUrl, id);
      navigation++;
      deleteDraft(id);
      if (get().reading?.id === id) set({ reading: null });
      await get().refreshSessions();
      if (get().selectedSessionId !== id) {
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
        selectedSessionId: null, report: null, evidence: [], preview: null, mainView: "chat", interrupt: null,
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
    const token = ++navigation;
    try {
      const { baseUrl, selectedSessionId, run } = get();
      if (run.status === "running" && selectedSessionId === id) {
        set({ reading: null });
        return;
      }
      const session = await getSession(baseUrl, id);
      if (navigation !== token) return;
      if (get().run.status === "running") {
        // Keep the active projection, pending acknowledgements and WS subscription intact.
        if (id !== get().selectedSessionId) {
          set({ reading: { id, items: projectionFromMessages(id, session.messages).items }, error: null });
        }
        return;
      }
      pendingInterjections.length = 0;
      evidenceRequest++;
      set({
        reading: null,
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
      if (token !== navigation) return;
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
    if (get().reading || get().compacting || get().creating) return false;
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
        draft: getDraft(selectedSessionId),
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
        return false;
      }
      return true;
    }
    set((state) => ({
      mainView: "chat",
      run: {
        ...appendUserMessage(state.run, trimmed, crypto.randomUUID(), images),
        sessionId: selectedSessionId,
        status: "running",
        runId: null,
        traceId: null,
        lastSeq: undefined,
      },
      error: null,
    }));
    try {
      const draft = getDraft(selectedSessionId);
      awaitingStart = draft.value.trim() === trimmed ? { owner: selectedSessionId, draft } : null;
      socket.sendRun(selectedSessionId, trimmed, { images, thinkingLevel });
    } catch (err) {
      awaitingStart = null;
      set({
        run: previousRun,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
    return true;
  },

  confirmInterruptContinue: () => {
    set({ interrupt: null });
  },

  sendContinue: () => {
    if (get().reading) return false;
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
      mainView: "chat",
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
      return false;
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
      if (get().selectedSessionId !== selectedSessionId) return false;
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
      if (get().selectedSessionId !== selectedSessionId) return false;
      set({
        compacting: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  sendFollowUp: (content, images) => {
    if (get().reading) return false;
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
      draft: getDraft(selectedSessionId),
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
      return false;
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
    const { run, reading } = get();
    if (reading || run.status !== "running" || !run.items.some((item) =>
      item.kind === "permission" && item.requestId === requestId && item.status === "pending")) return;
    if (!socket) {
      return;
    }
    try {
      socket.sendPermissionResponse(requestId, allow, scope);
    } catch {
      set({ error: "确认未发送，请检查连接后重试。" });
      return;
    }
    set((state) => ({
      run: resolvePermissionLocally(
        state.run,
        requestId,
        !allow ? "denied" : scope === "session" ? "session_allowed" : "allowed",
      ),
    }));
  },

  showPackageConfirm: (input) => {
    set((state) => {
      if (
        state.run.items.some(
          (item) => item.kind === "ask_user" && item.requestId === input.requestId,
        )
      ) {
        return state;
      }
      const question = input.message.trim()
        ? `${input.title}\n${input.message}`
        : input.title;
      return {
        run: {
          ...state.run,
          items: [
            ...state.run.items,
            {
              kind: "ask_user",
              id: input.requestId,
              requestId: input.requestId,
              question,
              options: ["是", "否"],
              status: "pending",
            },
          ],
        },
      };
    });
  },

  answerAskUser: (requestId, answer) => {
    const { run, reading, baseUrl } = get();
    const pending = run.items.find(
      (item) =>
        item.kind === "ask_user" &&
        item.requestId === requestId &&
        item.status === "pending",
    );
    if (reading || !pending || pending.kind !== "ask_user") return;
    if (run.status !== "running") {
      if (!pending.options?.includes("是") || !pending.options.includes("否")) {
        return;
      }
      void answerPackageConfirm(baseUrl, requestId, answer.trim() === "是")
        .then(() => {
          set((state) => ({
            run: resolveAskUserLocally(state.run, requestId, answer),
          }));
        })
        .catch((error: unknown) => {
          set({
            error: error instanceof Error ? error.message : String(error),
          });
        });
      return;
    }
    if (!socket) {
      return;
    }
    try {
      socket.sendUserAnswer(requestId, answer);
    } catch {
      set({ error: "回答未发送，请检查连接后重试。" });
      return;
    }
    set((state) => ({
      run: resolveAskUserLocally(state.run, requestId, answer),
    }));
  },

  setTracePanelOpen: (open) => {
    evidenceRequest++;
    set({ tracePanelOpen: open, preview: null });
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
    const token = ++evidenceRequest;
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
      if (token !== evidenceRequest || get().selectedSessionId !== selectedSessionId) return;
      set({ preview, error: null });
    } catch (err) {
      if (token !== evidenceRequest || get().selectedSessionId !== selectedSessionId) return;
      set({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  closeEvidencePreview: () => {
    evidenceRequest++;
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
