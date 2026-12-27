import type { AppConfig } from "@agent2026/shared";
import { User } from "lucide-react";
import { useState } from "react";
import { useSessionStore } from "@/stores/session-store";
import { useUiStore } from "@/stores/ui-store";
import { Glass } from "open-glass-ui";
import { GlassSelect } from "@/components/ui/select";
import { ThinkingLevelSlider } from "@/components/ui/thinking-level-slider";
import { UsageMeter } from "./usage-meter";
import { ChatPane } from "./chat-pane";
import { FirstUsePanel } from "./first-use-panel";
import { EvidenceSidebar } from "./evidence-sidebar";
import { RunDetails } from "./run-details";
import { SessionList } from "./session-list";

function runStatusLabel(status: string): string {
  if (status === "running") {
    return "运行中";
  }
  if (status === "completed") {
    return "已完成";
  }
  if (status === "stopped") {
    return "已停止";
  }
  if (status === "error") {
    return "出错";
  }
  return "空闲";
}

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
  const status = useSessionStore((s) => s.run.status);
  const runUsage = useSessionStore((s) => s.run.runUsage);
  const toolCalls = useSessionStore(
    (s) => s.run.items.filter((item) => item.kind === "tool").length,
  );
  const currentModel = config?.agents.default.model ?? "deepseek/deepseek-chat";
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
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-open-settings
          onClick={() => setView("settings")}
        >
          设置
        </button>
        <button type="button" className="avatar" aria-label="用户菜单">
          <User />
        </button>
      </Glass>
      <section className="metric-strip" aria-label="运行概览">
        <article className="metric-card">
          <span className="metric-label">状态</span>
          <strong className="metric-value">{runStatusLabel(status)}</strong>
        </article>
        <article className="metric-card">
          <span className="metric-label">工具调用</span>
          <strong className="metric-value">{toolCalls}</strong>
        </article>
        <article className="metric-card metric-card-usage">
          <span className="metric-label">Token</span>
          <strong className="metric-value">{runUsage?.totalTokens ?? 0}</strong>
          <UsageMeter usage={runUsage} compact />
        </article>
        <article className="metric-card metric-card-think" data-thinking-level="">
          <ThinkingLevelSlider
            value={thinkingLevel}
            onValueChange={setThinkingLevel}
          />
        </article>
      </section>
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
