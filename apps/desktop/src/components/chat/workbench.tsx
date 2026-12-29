import type { AppConfig } from "@agent2026/shared";
import { useState } from "react";
import { useSessionStore } from "@/stores/session-store";
import { useUiStore } from "@/stores/ui-store";
import { Glass } from "open-glass-ui";
import { GlassSelect } from "@/components/ui/select";
import { ThinkingLevelSlider } from "@/components/ui/thinking-level-slider";
import {
  findModelCapability,
  formatContextWindow,
} from "@/lib/model-capability";
import { ChatPane } from "./chat-pane";
import { FirstUsePanel } from "./first-use-panel";
import { EvidenceSidebar } from "./evidence-sidebar";
import { RunDetails } from "./run-details";
import { SessionList } from "./session-list";

function collectModelOptions(
  config: AppConfig | null,
  currentModel: string,
): string[] {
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
  const error = useSessionStore((s) => s.error);
  const sessions = useSessionStore((s) => s.sessions);
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
  const bindSelectedWorkspace = useSessionStore((s) => s.bindSelectedWorkspace);
  const selectedSession = sessions.find((item) => item.id === selectedSessionId);
  const needsWorkspace =
    Boolean(selectedSessionId) && selectedSession?.workspaceBound === false;
  const config = useSessionStore((s) => s.config);
  const tracePanelOpen = useSessionStore((s) => s.tracePanelOpen);
  const preview = useSessionStore((s) => s.preview);
  const closeEvidencePreview = useSessionStore((s) => s.closeEvidencePreview);
  const sidebarOpen = Boolean(preview) || tracePanelOpen;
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

  return (
    <div className="flex h-full min-h-0 flex-col" data-workbench>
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
      <FirstUsePanel />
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
        </p>
      ) : null}
      <div
        className={`workbench-grid${sidebarOpen ? " trace-visible" : " trace-collapsed"}`}
        data-trace-visible={tracePanelOpen}
      >
        <SessionList />
        <ChatPane />
        {preview ? (
          <EvidenceSidebar preview={preview} onClose={closeEvidencePreview} />
        ) : tracePanelOpen ? (
          <RunDetails />
        ) : null}
      </div>
    </div>
  );
}
