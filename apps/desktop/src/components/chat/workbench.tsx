import { useEffect, useRef, useState, type ReactNode } from "react";
import { SidebarToggle, Splitter, useNarrow } from "../layout/work-shell";
import { MessageBubble } from "./message-bubble";
import { ToolCard } from "./tool-card";
import type { AppConfig } from "@agent2026/shared";
import { useSessionStore } from "@/stores/session-store";
import { useUiStore } from "@/stores/ui-store";
import { Glass } from "open-glass-ui";
import { GlassSelect } from "@/components/ui/select";
import { ThinkingLevelSlider } from "@/components/ui/thinking-level-slider";
import { findModelCapability, formatContextWindow } from "@/lib/model-capability";
import { ChatPane } from "./chat-pane";
import { FirstUsePanel } from "./first-use-panel";
import { EvidenceSidebar } from "./evidence-sidebar";
import { RunDetails } from "./run-details";
import { SessionList } from "./session-list";

function collectModelOptions(config: AppConfig | null, currentModel: string): string[] {
  const fromConfig = config
    ? Object.entries(config.providers.entries).flatMap(([pid, entry]) =>
        (entry.models ?? []).map((m) => `${pid}/${m}`),
      )
    : [];
  const set = new Set(fromConfig);
  if (currentModel) {
    set.add(currentModel);
  }
  return [...set];
}

export function Workbench() {
  const modern = useUiStore((s) => s.modern);
  const drawer = useUiStore((s) => s.drawer);
  const narrow = useNarrow("(max-width: 1159px)");
  const reading = useSessionStore((s) => s.reading);
  const back = useSessionStore((s) => s.returnToRun);
  const select = useSessionStore((s) => s.selectSession);
  const running = useSessionStore((s) => s.run.status === "running");
  const pending = useSessionStore((s) =>
    s.run.items.some(
      (item) =>
        (item.kind === "permission" || item.kind === "ask_user") && item.status === "pending",
    ),
  );
  const error = useSessionStore((s) => s.error);
  const sessions = useSessionStore((s) => s.sessions);
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
  const bindSelectedWorkspace = useSessionStore((s) => s.bindSelectedWorkspace);
  const selectedSession = sessions.find((item) => item.id === selectedSessionId);
  const needsWorkspace = Boolean(selectedSessionId) && selectedSession?.workspaceBound === false;
  const config = useSessionStore((s) => s.config);
  const tracePanelOpen = useSessionStore((s) => s.tracePanelOpen);
  const preview = useSessionStore((s) => s.preview);
  const closeEvidencePreview = useSessionStore((s) => s.closeEvidencePreview);
  const sidebarOpen = !reading && (Boolean(preview) || tracePanelOpen);
  const detail = useRef<HTMLDivElement>(null);
  const setTrace = useSessionStore((s) => s.setTracePanelOpen);
  const modal = modern && narrow && sidebarOpen;
  useEffect(() => {
    if (!sidebarOpen || !modern) return;
    const trigger = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        drawer ||
        document.querySelector(
          '[role="dialog"], [role="listbox"], .reasoning[open], [data-session-menu]',
        )
      )
        return;
      if (event.key === "Escape") {
        if (preview) closeEvidencePreview();
        else setTrace(false);
      }
    };
    const nav = document.querySelector<HTMLElement>(".desk-nav");
    if (modal && nav) nav.inert = true;
    detail.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    window.addEventListener("keydown", onKey);
    return () => {
      if (nav) nav.inert = false;
      window.removeEventListener("keydown", onKey);
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [modal, modern, sidebarOpen, preview, drawer, setTrace, closeEvidencePreview]);
  const setDefaultModel = useSessionStore((s) => s.setDefaultModel);
  const thinkingLevel = useSessionStore((s) => s.thinkingLevel);
  const setThinkingLevel = useSessionStore((s) => s.setThinkingLevel);
  const modelCapabilities = useSessionStore((s) => s.modelCapabilities);
  const currentModel = config?.agents.default.model ?? "deepseek/deepseek-chat";
  const capability = findModelCapability(modelCapabilities, currentModel);
  const setView = useUiStore((s) => s.setView);
  const [switching, setSwitching] = useState(false);
  const modelOptions = collectModelOptions(config, currentModel);

  const onModelChange = async (next: string) => {
    if (!next || next === currentModel || switching) {
      return;
    }
    setSwitching(true);
    try {
      await setDefaultModel(next);
    } finally {
      setSwitching(false);
    }
  };

  useEffect(() => {
    const dismiss = (e: Event) => {
      const menu = document.querySelector<HTMLDetailsElement>(".reasoning[open]");
      if (!menu) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        e.preventDefault();
        menu.querySelector("summary")?.focus();
      } else if (menu.contains(e.target as Node)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, []);
  const controls = modern
    ? (compact: ReactNode) => (
        <div className="model-controls">
          <div className="model-select" title="更改全局默认模型">
            <GlassSelect
              className="model-switcher-trigger font-mono text-xs"
              value={currentModel}
              disabled={!config || switching || running}
              aria-label="选择默认模型"
              data-current-model={currentModel}
              options={modelOptions.map((model) => ({ value: model, label: model }))}
              onValueChange={(next) => {
                void onModelChange(next);
              }}
            />
          </div>
          <details className="reasoning" data-thinking-level="">
            <summary title="思考强度和上下文">{capability?.reasoning ? "思考" : "选项"}</summary>
            <div className="model-options">
              <strong>默认模型 · 全局生效</strong>
              <p>{currentModel}</p>
              {capability && (
                <p data-context-window={capability.contextWindow}>
                  上下文 {formatContextWindow(capability.contextWindow)}
                </p>
              )}
              {capability?.reasoning === false ? (
                <p>模型不支持思考强度</p>
              ) : (
                <ThinkingLevelSlider
                  value={thinkingLevel}
                  onValueChange={setThinkingLevel}
                  supportedLevels={capability?.thinkingLevels}
                />
              )}
              {compact}
              <button type="button" onClick={() => {
                useUiStore.getState().setSettingsSection("section-models");
                setView("settings");
              }}>
                管理模型
              </button>
            </div>
          </details>
        </div>
      )
    : undefined;

  if (reading) {
    return (
      <section data-workbench className="read-only" key={reading.id}>
        <header className="desk-head">
          {modern && <SidebarToggle />}
          <strong>{sessions.find((s) => s.id === reading.id)?.title || "未命名会话"} · 只读</strong>
          <button
            className="back-link"
            onClick={() => {
              back();
              if (pending) {
                setTrace(false);
                useSessionStore.getState().setMainView("chat");
                requestAnimationFrame(() =>
                  document
                    .querySelector("[data-pending-action]")
                    ?.scrollIntoView({ block: "center" }),
                );
              }
            }}
          >
            {pending ? "返回处理请求" : running ? "返回运行中会话" : "返回原会话"}
          </button>
          {!running && <button onClick={() => void select(reading.id)}>打开会话</button>}
        </header>
        <div className="thread-scroll">
          <div data-chat-list>
            {reading.items.length === 0 && <p>这个会话还没有消息。</p>}
            {reading.items.map((item) =>
              item.kind === "tool" ? (
                <ToolCard key={item.id} item={item} />
              ) : (
                <MessageBubble key={item.id} item={item} />
              ),
            )}
          </div>
        </div>
      </section>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col" data-workbench>
      {!modern && (
        <>
          <Glass as="div" className="topbar" material="regular">
            <span className="topbar-title">Agent 工作台</span>
            <GlassSelect
              className="model-switcher-trigger font-mono text-xs"
              value={currentModel}
              disabled={!config || switching}
              aria-label="选择默认模型"
              data-current-model={currentModel}
              options={modelOptions.map((model) => ({ value: model, label: model }))}
              onValueChange={(next) => {
                void onModelChange(next);
              }}
            />
            {capability ? (
              <span
                className="font-mono text-xs text-muted-foreground"
                data-context-window={capability.contextWindow}
              >
                上下文 {formatContextWindow(capability.contextWindow)}
              </span>
            ) : null}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-open-settings
              onClick={() => setView("settings")}
            >
              设置
            </button>
          </Glass>
          <div className="workbench-think" data-thinking-level="">
            <ThinkingLevelSlider
              value={thinkingLevel}
              onValueChange={setThinkingLevel}
              supportedLevels={capability?.thinkingLevels}
              disabled={capability ? !capability.reasoning : false}
            />
          </div>
        </>
      )}
      {!modern && <FirstUsePanel />}
      {needsWorkspace ? (
        <p className="border-b px-7 py-2 text-sm" data-workspace-required>
          当前会话尚未绑定工作区。
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            data-workspace-bind
            onClick={() => {
              void bindSelectedWorkspace();
            }}
          >
            选择并确认目录
          </button>
        </p>
      ) : null}
      {error ? (
        <p
          className="border-b px-7 py-2 text-sm"
          style={{
            borderColor: "var(--border)",
            color: "var(--destructive)",
            background: "color-mix(in srgb, var(--destructive) 10%, transparent)",
          }}
          data-app-error
        >
          {error}
          <button
            className="ml-3 underline"
            onClick={() => useSessionStore.setState({ error: null })}
          >
            关闭
          </button>
        </p>
      ) : null}
      <div
        className={`workbench-grid${sidebarOpen ? " trace-visible" : " trace-collapsed"}`}
        data-trace-visible={tracePanelOpen}
      >
        {!modern && <SessionList />}
        <ChatPane controls={controls} blocked={modal} />
        {modal && (
          <button
            className="desk-shade"
            aria-label="关闭详情"
            onClick={() => (preview ? closeEvidencePreview() : setTrace(false))}
          />
        )}
        {sidebarOpen && (
          <div ref={detail} className={modern ? "desk-detail" : "contents"}>
            {modern && !narrow && <Splitter side="info" />}
            {preview ? (
              <EvidenceSidebar preview={preview} onClose={closeEvidencePreview} />
            ) : (
              <RunDetails />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
