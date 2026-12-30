import { useSettingsFields } from "@/stores/settings-edits";
import { useEffect, useState } from "react";
import type {
  AppConfig,
  CredentialInfo,
  PrivacyDestinationsResponse,
} from "@agent2026/shared";
import {
  Bot,
  Brain,
  Check,
  Cpu,
  Folder,
  Info,
  Monitor,
  Moon,
  Palette,
  Puzzle,
  Shield,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import {
  extraProviderIds,
  providerFormat,
  resolveProviderId,
} from "@/lib/provider-id";
import { useSessionStore } from "@/stores/session-store";
import { useSettingsStore } from "@/stores/settings-store";
import { useUiStore } from "@/stores/ui-store";
import { useNarrow } from "../layout/work-shell";
import { fetchHealth, fetchPrivacy } from "@/lib/api";
import { Glass } from "open-glass-ui";
import { GlassSelect } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { ThinkingLevelSlider } from "@/components/ui/thinking-level-slider";
import {
  findModelCapability,
} from "@/lib/model-capability";
import { clampThinkingLevel } from "@/lib/thinking-level";
import { Toggle } from "@/components/ui/toggle";
import {
  DEFAULT_MAX_TOOL_CALLS,
  maxToolCallsSliderMax,
} from "@/lib/max-tool-calls";
import { McpSettingsPanel } from "./mcp-settings-panel";
import { MemorySettingsPanel } from "./memory-settings-panel";
import { WorkspaceSettingsPanel } from "./workspace-settings-panel";

const SECTIONS = [
  { id: "section-models", label: "模型与 Provider", icon: Cpu },
  { id: "section-agent", label: "Agent", icon: Bot },
  { id: "section-workspace", label: "工作区", icon: Folder },
  { id: "section-permissions", label: "权限", icon: Shield },
  { id: "section-appearance", label: "外观", icon: Palette },
  { id: "section-mcp", label: "MCP", icon: Puzzle },
  { id: "section-memory", label: "长期记忆", icon: Brain },
  { id: "section-advanced", label: "数据与隐私", icon: SlidersHorizontal },
  { id: "section-about", label: "关于", icon: Info },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

type ProviderId = string;

const PROVIDER_PRESETS: Record<
  ProviderId,
  {
    label: string;
    format: "openai_compatible" | "anthropic";
    baseUrl: string;
    apiKeyEnv: string;
    models: string[];
  }
> = {
  openai: {
    label: "OpenAI",
    format: "openai_compatible",
    baseUrl: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    models: ["gpt-4.1", "gpt-4o"],
  },
  anthropic: {
    label: "Anthropic",
    format: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    models: ["claude-sonnet-4-5", "claude-3-5-haiku-latest"],
  },
  custom: {
    label: "自定义（OpenAI 兼容）",
    format: "openai_compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    models: ["local-model"],
  },
};

function presetFor(providerId: string) {
  return providerId === "openai" ||
    providerId === "anthropic" ||
    providerId === "custom"
    ? PROVIDER_PRESETS[providerId]
    : undefined;
}

function entryBaseUrl(config: AppConfig, providerId: string): string {
  const entry = config.providers.entries[providerId];
  if (entry && "baseUrl" in entry && typeof entry.baseUrl === "string") {
    return entry.baseUrl;
  }
  return presetFor(providerId)?.baseUrl ?? "";
}

function entryApiKeyEnv(config: AppConfig, providerId: string): string {
  const entry = config.providers.entries[providerId];
  return (
    entry?.apiKeyEnv ??
    presetFor(providerId)?.apiKeyEnv ??
    "OPENAI_API_KEY"
  );
}

function entryModels(config: AppConfig, providerId: string): string[] {
  const entry = config.providers.entries[providerId];
  if (entry?.models && entry.models.length > 0) {
    return entry.models;
  }
  return presetFor(providerId)?.models ?? [];
}

function isProviderConfigured(
  config: AppConfig,
  credentials: Record<string, CredentialInfo>,
  providerId: string,
): boolean {
  const entry = config.providers.entries[providerId];
  if (!entry) {
    return false;
  }
  const cred = credentials[providerId];
  return Boolean(cred?.configured || cred?.set);
}

const SECTION_ID_SET = new Set<string>(SECTIONS.map((s) => s.id));

export function SettingsPage() {
  const baseUrl = useSessionStore((s) => s.baseUrl);
  const health = useSessionStore((s) => s.health);
  const theme = useUiStore((s) => s.theme);
  const setTheme = useUiStore((s) => s.setTheme);
  const settingsSection = useUiStore((s) => s.settingsSection);

  const config = useSettingsStore((s) => s.config);
  const credentials = useSettingsStore((s) => s.credentials);
  const system = useSettingsStore((s) => s.system);
  const loading = useSettingsStore((s) => s.loading);
  const saving = useSettingsStore((s) => s.saving);
  const error = useSettingsStore((s) => s.error);
  const saveHint = useSettingsStore((s) => s.saveHint);
  const hydrate = useSettingsStore((s) => s.hydrate);
  const saveProvider = useSettingsStore((s) => s.saveProvider);
  const saveAgent = useSettingsStore((s) => s.saveAgent);
  const savePermissions = useSettingsStore((s) => s.savePermissions);
  const clearHints = useSettingsStore((s) => s.clearHints);

  const modern = useUiStore((s) => s.modern);
  const toggleLayout = useUiStore((s) => s.toggleLayout);
  const [checking, setChecking] = useState(false);
  const [privacyFailed, setPrivacyFailed] = useState(false);
  const [privacyRefresh, setPrivacyRefresh] = useState(0);
  const [filter, setFilter] = useState("");
  const compact = useNarrow("(max-width: 1159px)");
  const [active, setActive] = useState<SectionId>("section-models");
  const [appearanceHint, setAppearanceHint] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState<PrivacyDestinationsResponse | null>(
    null,
  );

  const unsaved = useUiStore((s) => s.unsaved);
  const modelCapabilities = useSessionStore((s) => s.modelCapabilities);
  const agent = config?.agents.default;
  const capability = findModelCapability(modelCapabilities, agent?.model);
  const savedProvider = config ? resolveProviderId(config) : "openai";
  const modelRef = agent?.model ?? "gpt-4.1";
  const providerForm = useSettingsFields("模型", {
    providerId: savedProvider,
    providerBaseUrl: config ? entryBaseUrl(config, savedProvider) : PROVIDER_PRESETS.openai.baseUrl,
    apiKeyEnv: config ? entryApiKeyEnv(config, savedProvider) : PROVIDER_PRESETS.openai.apiKeyEnv,
    apiKeyDraft: "",
    modelName: modelRef.slice(modelRef.indexOf("/") + 1),
  });
  const { providerId, providerBaseUrl, apiKeyEnv, apiKeyDraft, modelName } = providerForm.values;
  const tools = agent?.tools.builtin;
  const agentForm = useSettingsFields("Agent", {
    systemPrompt: agent?.systemPrompt ?? "",
    httpFetch: tools?.includes("http_fetch") ?? true,
    readFile: tools?.includes("read_file") ?? true,
    listDir: tools?.includes("list_dir") ?? true,
    searchText: tools?.includes("search_text") ?? true,
    maxTurns: agent?.maxTurns ?? 10,
    maxToolCallsUnlimited: agent?.maxToolCalls == null,
    maxToolCallsValue: agent?.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS,
    thinkingLevel: clampThinkingLevel(agent?.thinkingLevel ?? "off", capability?.thinkingLevels),
  });
  const { systemPrompt, httpFetch, readFile, listDir, searchText, maxTurns,
    maxToolCallsUnlimited, maxToolCallsValue, thinkingLevel } = agentForm.values;
  const permissionForm = useSettingsFields("权限", {
    permMode: config?.permissions.mode ?? "default",
    allowlistText: config?.permissions.allowlist.join("\n") ?? "",
  });
  const { permMode, allowlistText } = permissionForm.values;

  useEffect(() => {
    if (!baseUrl) {
      return;
    }
    void hydrate(baseUrl);
  }, [baseUrl, hydrate]);

  useEffect(() => {
    if (!baseUrl || (modern && active !== "section-advanced")) return;
    let current = true;
    setPrivacy(null);
    setPrivacyFailed(false);
    void fetchPrivacy(baseUrl)
      .then((data) => { if (current) setPrivacy(data); })
      .catch(() => { if (current) setPrivacyFailed(true); });
    return () => { current = false; };
  }, [active, baseUrl, modern, privacyRefresh, config]);

  const scrollTo = (id: SectionId) => {
    if (active !== id) {
      clearHints();
      setAppearanceHint(null);
    }
    setActive(id);
    useUiStore.getState().setSettingsSection(id);
    if (modern) {
      document.querySelector(".settings-content")?.scrollTo({ top: 0 });
      return;
    }
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Deep-link from other views (e.g. memory browser → 长期记忆)
  useEffect(() => {
    if (loading) {
      return;
    }
    if (!SECTION_ID_SET.has(settingsSection)) {
      return;
    }
    const id = settingsSection as SectionId;
    setActive(id);
    if (modern) document.querySelector(".settings-content")?.scrollTo({ top: 0 });
    else document.getElementById(id)?.scrollIntoView({ behavior: "instant", block: "start" });
  }, [settingsSection, loading, modern]);

  const applyProviderPreset = (id: ProviderId) => {
    if (unsaved.includes("模型") && !window.confirm("切换服务将放弃未保存的模型设置，确认切换？")) return;
    const preset = presetFor(id);
    providerForm.edit("providerId", id);
    providerForm.edit("providerBaseUrl",
      config
        ? entryBaseUrl(config, id) || preset?.baseUrl || ""
        : preset?.baseUrl || "",
    );
    providerForm.edit("apiKeyEnv",
      config
        ? entryApiKeyEnv(config, id) || preset?.apiKeyEnv || "OPENAI_API_KEY"
        : preset?.apiKeyEnv || "OPENAI_API_KEY",
    );
    const models = config ? entryModels(config, id) : preset?.models ?? [];
    providerForm.edit("modelName", models[0] ?? preset?.models[0] ?? "");
    providerForm.edit("apiKeyDraft", "");
    clearHints();
  };

  const providerChips = [
    ["openai", "OpenAI"],
    ["anthropic", "Anthropic"],
    ["custom", "自定义"],
    ...extraProviderIds(config).map((id) => [id, id] as const),
  ] as const;

  const credential = credentials[providerId];
  const keyFromEnv = credential?.source === "env";
  const keyConfigured = Boolean(credential?.configured || credential?.set);

  const statusLine = error ?? saveHint ?? appearanceHint;
  const filteredSections = SECTIONS.filter((section) =>
    section.label.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <div data-settings-page className="flex h-full min-h-0 flex-col">
      <Glass as="div" className="topbar" material="regular">
        <span className="topbar-title">设置</span>
      </Glass>

      <div className="content">
        <div className="settings-shell">
          <Glass as="nav" className="settings-sidebar" material="regular" aria-label="设置分类">
            {modern && compact ? (
              <select className="desk-search" aria-label="切换设置分类" value={active}
                onChange={(e) => scrollTo(e.target.value as SectionId)}>
                {SECTIONS.map(({id, label}) => <option key={id} value={id}>{label}</option>)}
              </select>
            ) : <>
              <input className="desk-search" type="search" aria-label="查找设置分类" placeholder="查找设置分类"
                value={filter} onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setFilter("");
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && filteredSections[0]) scrollTo(filteredSections[0].id);
                }} />
              {!filteredSections.length && <span className="helper-text">未找到分类</span>}
              {filteredSections.map((section) => {
                const Icon = section.icon;
                return (
                  <button
                    key={section.id}
                    type="button"
                    className={`settings-sidebar-item${active === section.id ? " active" : ""}`}
                    aria-current={active === section.id ? "page" : undefined}
                    data-settings-nav={section.id}
                    onClick={() => scrollTo(section.id)}
                  >
                    <Icon aria-hidden />
                    <span>{section.label}</span>
                  </button>
                );
              })}
            </>}
            <button type="button" className="settings-sidebar-item" data-toggle-layout onClick={toggleLayout}>
              {modern ? "切换到经典布局" : "使用新版工作台"}
            </button>
          </Glass>

          <div className="settings-content">
            {loading && !config ? (
              <p className="helper-text">正在加载配置…</p>
            ) : null}
            {unsaved.length > 0 && (
              <div className="settings-unsaved" role="status" data-settings-unsaved>
                尚未保存 · {unsaved.join("、")}
              </div>
            )}
            {statusLine ? (
              <p
                className="helper-text"
                role={error ? "alert" : "status"}
                data-settings-hint
                data-settings-error={error ? "true" : undefined}
              >
                {statusLine}
              </p>
            ) : null}

            <section className="settings-section" id="section-models" hidden={modern && active !== "section-models"}>
              <div className="section-card">
                <div className="section-header">
                  <h2 className="section-title">模型与 Provider</h2>
                  <p className="section-subtitle">
                    填写 Base URL、模型名和 Token。OpenAI 兼容与 Anthropic 可切换，保存后下一轮对话生效。DeepSeek 等网关用「自定义」。
                  </p>
                </div>
                <div className="section-body">
                  <div className="field-group">
                    <span className="field-label">默认 Provider</span>
                    {config ? (
                      <span className="field-value">
                        当前默认模型 {config.agents.default.model}
                      </span>
                    ) : null}
                    <div className="provider-segment" role="radiogroup">
                      {providerChips.map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={providerId === id}
                          className={`provider-chip${providerId === id ? " active" : ""}`}
                          onClick={() => applyProviderPreset(id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="provider-list">
                    <ProviderCard
                      name="OpenAI"
                      meta={
                        config
                          ? entryBaseUrl(config, "openai") ||
                            PROVIDER_PRESETS.openai.baseUrl
                          : PROVIDER_PRESETS.openai.baseUrl
                      }
                      configured={
                        config
                          ? isProviderConfigured(config, credentials, "openai")
                          : false
                      }
                      onEdit={() => applyProviderPreset("openai")}
                    />
                    <ProviderCard
                      name="Anthropic"
                      meta={
                        config
                          ? entryBaseUrl(config, "anthropic") ||
                            PROVIDER_PRESETS.anthropic.baseUrl
                          : PROVIDER_PRESETS.anthropic.baseUrl
                      }
                      configured={
                        config
                          ? isProviderConfigured(config, credentials, "anthropic")
                          : false
                      }
                      onEdit={() => applyProviderPreset("anthropic")}
                    />
                    <ProviderCard
                      name="自定义"
                      meta={
                        config
                          ? entryBaseUrl(config, "custom") || "未设置"
                          : "未设置"
                      }
                      configured={
                        config
                          ? isProviderConfigured(config, credentials, "custom")
                          : false
                      }
                      onEdit={() => applyProviderPreset("custom")}
                    />
                    {extraProviderIds(config).map((id) => (
                      <ProviderCard
                        key={id}
                        name={id}
                        meta={
                          config ? entryBaseUrl(config, id) || "未设置" : "未设置"
                        }
                        configured={
                          config
                            ? isProviderConfigured(config, credentials, id)
                            : false
                        }
                        onEdit={() => applyProviderPreset(id)}
                      />
                    ))}
                  </div>

                  <div className="field-group input-medium">
                    <label className="field-label" htmlFor="api-base-url">
                      API Base URL
                    </label>
                    <input
                      className="text-input"
                      id="api-base-url"
                      value={providerBaseUrl}
                      onChange={(e) => {
                        providerForm.edit("providerBaseUrl", e.target.value);
                        clearHints();
                      }}
                      autoComplete="off"
                    />
                  </div>

                  <div className="field-group input-medium">
                    <label className="field-label" htmlFor="api-key">
                      API Key
                    </label>
                    <input
                      className="text-input"
                      id="api-key"
                      type="password"
                      value={apiKeyDraft}
                      disabled={keyFromEnv}
                      placeholder={
                        keyFromEnv
                          ? "来自环境变量（只读）"
                          : keyConfigured
                            ? "已配置 — 输入新值以替换"
                            : "输入 API Key"
                      }
                      autoComplete="off"
                      onChange={(e) => {
                        providerForm.edit("apiKeyDraft", e.target.value);
                        clearHints();
                      }}
                    />
                    {keyConfigured ? (
                      <span className="badge badge-success" style={{ marginTop: 8 }}>
                        <Check width={12} height={12} aria-hidden />
                        {keyFromEnv ? "当前已配置（环境变量）" : "当前已配置"}
                      </span>
                    ) : (
                      <span className="badge badge-muted" style={{ marginTop: 8 }}>
                        当前未配置
                      </span>
                    )}
                    <span className="field-hint">密钥只写入，不会在界面回显。</span>
                  </div>

                  <div className="field-group input-short">
                    <label className="field-label" htmlFor="api-key-env">
                      引用名
                    </label>
                    <input
                      className="text-input"
                      id="api-key-env"
                      value={apiKeyEnv}
                      onChange={(e) => {
                        providerForm.edit("apiKeyEnv", e.target.value);
                        providerForm.edit("apiKeyDraft", "");
                        clearHints();
                      }}
                    />
                    <span className="field-hint">
                      对应环境变量名，用于运行时的凭据读取。
                    </span>
                  </div>

                  <div className="field-group input-medium">
                    <label className="field-label" htmlFor="model-name">
                      模型名
                    </label>
                    <input
                      className="text-input"
                      id="model-name"
                      value={modelName}
                      onChange={(e) => {
                        providerForm.edit("modelName", e.target.value);
                        clearHints();
                      }}
                      autoComplete="off"
                      placeholder="gpt-4.1"
                    />
                    <span className="field-hint">
                      保存为 {providerId}/{modelName.trim() || "…"}，工作台可在已保存模型间切换。
                    </span>
                  </div>

                  <div className="action-row">
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={saving || !providerBaseUrl.trim() || !apiKeyEnv.trim() || !modelName.trim()}
                      data-settings-save-provider
                      onClick={() => {
                        if (!baseUrl) {
                          return;
                        }
                        setAppearanceHint(null);
                        const existing = config
                          ? entryModels(config, providerId)
                          : [];
                        void saveProvider(baseUrl, {
                          providerId,
                          format: providerFormat(config, providerId),
                          baseUrl: providerBaseUrl.trim(),
                          apiKeyEnv: apiKeyEnv.trim(),
                          model: `${providerId}/${modelName.trim()}`,
                          models:
                            existing.length > 0
                              ? existing.includes(modelName.trim())
                                ? existing
                                : [...existing, modelName.trim()]
                              : [modelName.trim()],
                          apiKey: keyFromEnv ? undefined : apiKeyDraft || undefined,
                        }).then(providerForm.savedRevision, () => {});
                      }}
                    >
                      {saving ? "保存中…" : "保存"}
                    </button>
                    <span className="helper-text">保存后从下一轮对话生效</span>
                  </div>
                </div>
              </div>
            </section>

            <section className="settings-section" id="section-agent" hidden={modern && active !== "section-agent"}>
              <div className="section-card">
                <div className="section-header">
                  <h2 className="section-title">Agent</h2>
                  <p className="section-subtitle">
                    调整系统提示词、内置工具开关与调用限制。
                  </p>
                </div>
                <div className="section-body">
                  <div className="field-group">
                    <label className="field-label" htmlFor="system-prompt">
                      系统提示词
                    </label>
                    <textarea
                      className="textarea"
                      id="system-prompt"
                      value={systemPrompt}
                      onChange={(e) => {
                        agentForm.edit("systemPrompt", e.target.value);
                        clearHints();
                      }}
                    />
                  </div>

                  <div className="field-group">
                    <span className="field-label">内置工具</span>
                    <div className="switch-row">
                      <div className="switch-label">
                        <span className="switch-title">http_fetch</span>
                        <span className="switch-desc">
                          允许 Agent 发起 HTTP 请求获取网络内容
                        </span>
                      </div>
                      <Toggle
                        checked={httpFetch}
                        aria-label="启用 http_fetch"
                        onCheckedChange={(next) => {
                          agentForm.edit("httpFetch", next);
                          clearHints();
                        }}
                      />
                    </div>
                    <div className="switch-row">
                      <div className="switch-label">
                        <span className="switch-title">read_file</span>
                        <span className="switch-desc">
                          允许 Agent 读取本地文件内容
                        </span>
                      </div>
                      <Toggle
                        checked={readFile}
                        aria-label="启用 read_file"
                        onCheckedChange={(next) => {
                          agentForm.edit("readFile", next);
                          clearHints();
                        }}
                      />
                    </div>
                    <div className="switch-row">
                      <div className="switch-label">
                        <span className="switch-title">list_dir</span>
                        <span className="switch-desc">
                          允许 Agent 列出工作区目录
                        </span>
                      </div>
                      <Toggle
                        checked={listDir}
                        aria-label="启用 list_dir"
                        onCheckedChange={(next) => {
                          agentForm.edit("listDir", next);
                          clearHints();
                        }}
                      />
                    </div>
                    <div className="switch-row">
                      <div className="switch-label">
                        <span className="switch-title">search_text</span>
                        <span className="switch-desc">
                          允许 Agent 搜索工作区文本
                        </span>
                      </div>
                      <Toggle
                        checked={searchText}
                        aria-label="启用 search_text"
                        onCheckedChange={(next) => {
                          agentForm.edit("searchText", next);
                          clearHints();
                        }}
                      />
                    </div>
                  </div>

                  <div className="field-group">
                    <Slider
                      id="max-turns"
                      min={1}
                      max={50}
                      value={maxTurns}
                      label="最大轮次"
                      aria-label="最大轮次"
                      aria-valuetext={`${maxTurns} 轮`}
                      onValueChange={(next) => {
                        agentForm.edit("maxTurns", next);
                        clearHints();
                      }}
                    />
                  </div>

                  <div className="switch-row">
                    <div className="switch-label">
                      <span className="switch-title">不限制工具调用次数</span>
                      <span className="switch-desc">
                        打开后不再限制单次运行的工具调用次数
                      </span>
                    </div>
                    <Toggle
                      checked={maxToolCallsUnlimited}
                      aria-label="不限制工具调用次数"
                      onCheckedChange={(next) => {
                        agentForm.edit("maxToolCallsUnlimited", next);
                        clearHints();
                      }}
                    />
                  </div>

                  <div className="field-group">
                    <Slider
                      id="max-tool-calls"
                      min={1}
                      max={maxToolCallsSliderMax(
                        maxToolCallsUnlimited ? null : maxToolCallsValue,
                      )}
                      value={maxToolCallsValue}
                      disabled={maxToolCallsUnlimited}
                      label="最大工具调用次数"
                      aria-label="最大工具调用次数"
                      aria-valuetext={
                        maxToolCallsUnlimited
                          ? "不限制"
                          : `${maxToolCallsValue} 次`
                      }
                      onValueChange={(next) => {
                        agentForm.edit("maxToolCallsValue", next);
                        clearHints();
                      }}
                    />
                    {maxToolCallsUnlimited ? (
                      <p className="helper-text">当前不限制工具次数</p>
                    ) : null}
                  </div>

                  <div className="field-group">
                    <ThinkingLevelSlider
                      id="thinking-level"
                      value={thinkingLevel}
                      supportedLevels={capability?.thinkingLevels}
                      disabled={capability ? !capability.reasoning : false}
                      onValueChange={(next) => {
                        agentForm.edit("thinkingLevel", next);
                        clearHints();
                      }}
                    />
                  </div>

                  <div className="action-row">
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={saving}
                      data-settings-save-agent
                      onClick={() => {
                        if (!baseUrl) {
                          return;
                        }
                        setAppearanceHint(null);
                        const builtin: Array<
                          "http_fetch" | "read_file" | "list_dir" | "search_text"
                        > = [];
                        if (httpFetch) {
                          builtin.push("http_fetch");
                        }
                        if (readFile) {
                          builtin.push("read_file");
                        }
                        if (listDir) {
                          builtin.push("list_dir");
                        }
                        if (searchText) {
                          builtin.push("search_text");
                        }
                        void saveAgent(baseUrl, {
                          systemPrompt,
                          builtin,
                          maxTurns,
                          maxToolCalls: maxToolCallsUnlimited
                            ? null
                            : maxToolCallsValue,
                          thinkingLevel: clampThinkingLevel(
                            thinkingLevel,
                            capability?.thinkingLevels,
                          ),
                        }).then(agentForm.savedRevision, () => {});
                      }}
                    >
                      {saving ? "保存中…" : "保存"}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <section className="settings-section" id="section-workspace" hidden={modern && active !== "section-workspace"}>
              <div className="section-card">
                <div className="section-header">
                  <h2 className="section-title">工作区</h2>
                  <p className="section-subtitle">
                    绑定可信目录，限制会话可读取的本地范围。
                  </p>
                </div>
                <div className="section-body">
                  {baseUrl ? (
                    <WorkspaceSettingsPanel baseUrl={baseUrl} />
                  ) : (
                    <p className="helper-text">服务尚未就绪</p>
                  )}
                </div>
              </div>
            </section>

            <section className="settings-section" id="section-permissions" hidden={modern && active !== "section-permissions"}>
              <div className="section-card">
                <div className="section-header">
                  <h2 className="section-title">权限</h2>
                  <p className="section-subtitle">
                    控制 Agent 执行敏感操作时的确认策略。
                  </p>
                </div>
                <div className="section-body">
                  <div className="field-group input-medium">
                    <label className="field-label" htmlFor="perm-mode">
                      权限模式
                    </label>
                    <span className="field-value">
                      当前
                      {permMode === "ask_all"
                        ? "每次询问"
                        : permMode === "allowlist"
                          ? "仅允许列表"
                          : "默认确认"}
                    </span>
                    <GlassSelect
                      className="select"
                      id="perm-mode"
                      value={permMode}
                      options={[
                        { value: "default", label: "默认确认" },
                        { value: "ask_all", label: "每次询问" },
                        { value: "allowlist", label: "仅允许列表" },
                      ]}
                      onValueChange={(next) => {
                        permissionForm.edit("permMode", next as "default" | "ask_all" | "allowlist");
                        clearHints();
                      }}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="allowlist">
                      允许列表
                    </label>
                    <textarea
                      className="textarea"
                      id="allowlist"
                      placeholder={"http_fetch\nread_file"}
                      value={allowlistText}
                      onChange={(e) => {
                        permissionForm.edit("allowlistText", e.target.value);
                        clearHints();
                      }}
                    />
                    <span className="field-hint">
                      每行一个工具名；仅在「仅允许列表」模式下生效。
                    </span>
                  </div>
                  <div className="action-row">
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={saving}
                      data-settings-save-permissions
                      onClick={() => {
                        if (!baseUrl) {
                          return;
                        }
                        setAppearanceHint(null);
                        void savePermissions(baseUrl, {
                          mode: permMode,
                          allowlist: allowlistText
                            .split("\n")
                            .map((line) => line.trim())
                            .filter(Boolean),
                        }).then(permissionForm.savedRevision, () => {});
                      }}
                    >
                      {saving ? "保存中…" : "保存"}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <section className="settings-section" id="section-appearance" hidden={modern && active !== "section-appearance"}>
              <div className="section-card">
                <div className="section-header">
                  <h2 className="section-title">外观</h2>
                  <p className="section-subtitle">主题偏好保存在本机，立即生效。</p>
                </div>
                <div className="section-body">
                  <div className="field-group">
                    <span className="field-label">主题</span>
                    <span className="field-value">
                      当前
                      {theme === "light"
                        ? "浅色"
                        : theme === "dark"
                          ? "深色"
                          : "跟随系统"}
                    </span>
                    <div className="theme-grid">
                      {(
                        [
                          ["light", "浅色", Sun],
                          ["dark", "深色", Moon],
                          ["system", "跟随系统", Monitor],
                        ] as const
                      ).map(([id, label, Icon]) => (
                        <button
                          key={id}
                          type="button"
                          className={`theme-card${theme === id ? " active" : ""}`}
                          data-theme-option={id}
                          onClick={() => {
                            setTheme(id);
                            setAppearanceHint("主题已应用");
                            clearHints();
                          }}
                        >
                          <Icon aria-hidden />
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section className="settings-section" id="section-mcp" hidden={modern && active !== "section-mcp"}>
              <div className="section-card">
                <div className="section-header">
                  <h2 className="section-title">MCP</h2>
                  <p className="section-subtitle">
                    Model Context Protocol 服务器配置。
                  </p>
                </div>
                <div className="section-body">
                  {config && baseUrl ? (
                    <McpSettingsPanel baseUrl={baseUrl} config={config} />
                  ) : (
                    <p className="helper-text">加载配置中…</p>
                  )}
                </div>
              </div>
            </section>

            <section className="settings-section" id="section-memory" hidden={modern && active !== "section-memory"}>
              <div className="section-card">
                <div className="section-header">
                  <h2 className="section-title">长期记忆</h2>
                  <p className="section-subtitle">
                    跨会话检索/写入走 OpenViking（AGPLv3 可选）
                  </p>
                </div>
                <div className="section-body">
                  {config && baseUrl ? (
                    <MemorySettingsPanel
                      baseUrl={baseUrl}
                      config={config}
                      onScrollToModels={() => scrollTo("section-models")}
                    />
                  ) : (
                    <p className="helper-text">加载配置中…</p>
                  )}
                </div>
              </div>
            </section>

            <section className="settings-section" id="section-advanced" hidden={modern && active !== "section-advanced"}>
              <div className="section-card">
                <div className="section-header">
                  <h2 className="section-title">数据与隐私</h2>
                  <p className="section-subtitle">根据已保存的配置，查看对话、工作区文件和凭据的处理方式。</p>
                </div>
                <div className="section-body">
                  <div data-privacy-destinations>
                    {privacyFailed ? <p role="alert">无法读取数据去向，请检查本地服务。</p>
                      : !privacy && <p role="status">正在读取当前配置…</p>}
                    <ul>
                      {(privacy?.destinations ?? []).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                    {privacy?.credentialStore.recommendation ? (
                      <p className="helper-text">
                        {privacy.credentialStore.recommendation}
                      </p>
                    ) : null}
                  </div>
                  <button className="btn" type="button" onClick={() => setPrivacyRefresh((n) => n + 1)}>
                    刷新数据去向
                  </button>
                </div>
              </div>
            </section>

            <section className="settings-section" id="section-about" hidden={modern && active !== "section-about"}>
              <div className="section-card">
                <div className="section-header">
                  <h2 className="section-title">关于</h2>
                  <p className="section-subtitle">运行时与本机配置路径。</p>
                </div>
                <div className="section-body">
                  <dl className="about-list">
                    <div className="about-row">
                      <dt>版本</dt>
                      <dd>{system?.version ?? "0.0.0"}</dd>
                    </div>
                    <div className="about-row">
                      <dt>服务地址</dt>
                      <dd>{baseUrl || "—"}</dd>
                    </div>
                    <div className="about-row">
                      <dt>健康检查</dt>
                      <dd role="status">{health}</dd>
                    </div>
                    <div className="about-row">
                      <dt>配置路径</dt>
                      <dd>{system?.configPath ?? "~/.agent2026/config.yaml"}</dd>
                    </div>
                    <div className="about-row">
                      <dt>凭据路径</dt>
                      <dd>
                        {system?.credentialsPath ?? "~/.agent2026/pi/auth.json"}
                      </dd>
                    </div>
                  </dl>
                  <div className="action-row">
                    <button className="btn" type="button" disabled={checking || !baseUrl}
                      onClick={async () => {
                        setChecking(true);
                        try {
                          const result = await fetchHealth(baseUrl);
                          useSessionStore.setState({ health: result.ok ? '正常 (' + result.version + ')' : "异常" });
                        } catch {
                          useSessionStore.setState({ health: "无法连接本地服务" });
                        } finally {
                          setChecking(false);
                        }
                      }}>
                      {checking ? "检查中…" : "重新检查本地服务"}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

function ProviderCard({
  name,
  meta,
  configured,
  onEdit,
}: {
  name: string;
  meta: string;
  configured: boolean;
  onEdit: () => void;
}) {
  return (
    <div className="provider-card">
      <div className="provider-info">
        <span className="provider-name">{name}</span>
        <span className="provider-meta">{meta}</span>
      </div>
      <div className="action-row">
        {configured ? (
          <span className="badge badge-success">
            <Check width={12} height={12} aria-hidden />
            当前已配置
          </span>
        ) : (
          <span className="badge badge-muted">当前未配置</span>
        )}
        <button className="btn btn-secondary btn-sm" type="button" onClick={onEdit}>
          编辑
        </button>
      </div>
    </div>
  );
}
