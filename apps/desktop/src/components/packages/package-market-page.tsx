import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CatalogPackage,
  InstalledPackage,
  PackageResourceType,
} from "@agent2026/shared";
import {
  disablePackage,
  enablePackage,
  fetchInstalledPackages,
  fetchPackageCatalog,
  fetchPackageDetail,
  installPackage,
  uninstallPackage,
  updatePackage,
} from "@/lib/api";
import { useSessionStore } from "@/stores/session-store";

type MarketScope = "installable" | "all" | PackageResourceType;

const SCOPES: Array<{ id: MarketScope; label: string }> = [
  { id: "installable", label: "可安装" },
  { id: "all", label: "全部" },
  { id: "skill", label: "Skill" },
  { id: "prompt", label: "Prompt" },
  { id: "extension", label: "Extension" },
  { id: "theme", label: "Theme" },
];

function plainDescription(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function usageHint(entry: InstalledPackage): string {
  const commands = [
    ...entry.skills.map((skill) => `/skill:${skill.name}`),
    ...entry.prompts.map((prompt) => `/${prompt.name}`),
    ...(entry.commands ?? []).map((command) => `/${command.name}`),
  ];
  const tools = (entry.tools ?? []).map((tool) => tool.name);
  if (commands.length === 0 && tools.length === 0) {
    return "已启用。这个包当前没有可在对话里调用的技能、提示词、工具或命令。";
  }
  const parts: string[] = [];
  if (commands.length > 0) {
    parts.push(`在对话输入框键入 ${commands.join("、")} 使用`);
  }
  if (tools.length > 0) {
    parts.push(
      `对话中模型可调用这些工具，执行前按当前权限设置确认：${tools.join("、")}`,
    );
  }
  return `已启用。${parts.join("。")}。`;
}

export function PackageMarketPage() {
  const baseUrl = useSessionStore((s) => s.baseUrl);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<MarketScope>("installable");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<CatalogPackage[]>([]);
  const [total, setTotal] = useState(0);
  const [stale, setStale] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [installed, setInstalled] = useState<InstalledPackage[]>([]);
  const [selectedName, setSelectedName] = useState("");
  const request = useRef(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showInstalledOnly, setShowInstalledOnly] = useState(false);
  const [detail, setDetail] = useState<CatalogPackage | null>(null);
  const [detailUncertain, setDetailUncertain] = useState(false);

  async function reload(nextPage = page, options?: { quiet?: boolean }) {
    if (!baseUrl) {
      return;
    }
    const ticket = ++request.current;
    if (!options?.quiet) {
      setError("");
      setLoading(true);
    }
    try {
      const [catalog, local] = await Promise.all([
        fetchPackageCatalog(baseUrl, {
          q: query,
          type:
            scope === "skill" ||
            scope === "prompt" ||
            scope === "extension" ||
            scope === "theme"
              ? scope
              : undefined,
          installable: scope === "installable",
          page: nextPage,
        }),
        fetchInstalledPackages(baseUrl),
      ]);
      if (ticket !== request.current) return;
      setError("");
      setItems(catalog.items);
      setTotal(catalog.total);
      setStale(Boolean(catalog.stale));
      setSyncing(Boolean(catalog.syncing));
      setInstalled(local.packages);
    } catch (err) {
      if (ticket !== request.current) return;
      if (!options?.quiet || items.length === 0) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (ticket === request.current) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    setPage(1);
    const timer = window.setTimeout(() => {
      void reload(1);
    }, query ? 280 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl, scope, query]);

  useEffect(() => {
    if (!syncing) {
      return;
    }
    const timer = window.setTimeout(() => {
      void reload(page, { quiet: true });
    }, 4000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncing, page, query, scope]);

  const pageCount = useMemo(
    () => Math.max(1, Math.ceil(total / 50)),
    [total],
  );

  async function runAction(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await reload(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const visibleItems = showInstalledOnly
    ? installed.map((entry) => {
        const fromCatalog = items.find((item) => item.name === entry.name);
        return (
          fromCatalog ?? {
            name: entry.name,
            version: entry.version,
            description:
              entry.skills[0]?.description ?? entry.prompts[0]?.description ?? "",
            author: "",
            downloadsMonthly: 0,
            updatedAt: entry.installedAt,
            types: [
              ...(entry.skills.length > 0 ? (["skill"] as const) : []),
              ...(entry.prompts.length > 0 ? (["prompt"] as const) : []),
              ...((entry.tools ?? []).length > 0 || (entry.commands ?? []).length > 0
                ? (["extension"] as const)
                : []),
            ],
            installable: true,
            installed: { version: entry.version, enabled: entry.enabled },
          }
        );
      })
    : items;
  const listed = visibleItems.find((item) => item.name === selectedName) ?? visibleItems[0];
  const selected = detail && listed && detail.name === listed.name ? detail : listed;
  const selectedInstalled = installed.find((entry) => entry.name === selected?.name);

  useEffect(() => {
    if (!baseUrl || !listed?.name) {
      setDetail(null);
      setDetailUncertain(false);
      return;
    }
    let cancelled = false;
    setDetailUncertain(false);
    void fetchPackageDetail(baseUrl, listed.name)
      .then((next) => {
        if (cancelled) return;
        setDetail(next);
        setItems((current) =>
          current.map((item) =>
            item.name === next.name
              ? { ...next, installed: next.installed ?? item.installed }
              : item,
          ),
        );
      })
      .catch(() => {
        if (!cancelled) {
          setDetail(null);
          setDetailUncertain(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [baseUrl, listed?.name]);
  const updateAvailable = Boolean(selected && selectedInstalled && selected.version !== selectedInstalled.version);
  const selectedDescription = plainDescription(selected?.description ?? "");

  return (
    <div className="package-market-page" data-package-market>
      <header className="package-market-header">
        <h1>工具市场</h1>
        <p>默认可安装技能、提示词和扩展。主题可以浏览。</p>
      </header>
      <div className="package-market-toolbar">
        <input
          aria-label="搜索工具包"
          data-package-search
          value={query}
          placeholder="搜索包名、简介或作者"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              setPage(1);
              void reload(1);
            }
          }}
        />
        <div className="package-market-filters">
          {SCOPES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={!showInstalledOnly && scope === item.id ? "btn btn-primary" : "btn"}
              aria-pressed={!showInstalledOnly && scope === item.id}
              onClick={() => {
                setShowInstalledOnly(false);
                setScope(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            className={showInstalledOnly ? "btn btn-primary" : "btn"}
            aria-pressed={showInstalledOnly}
            onClick={() => setShowInstalledOnly((current) => !current)}
          >
            已安装
          </button>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setPage(1);
            void reload(1);
          }}
        >
          搜索
        </button>
      </div>
      {loading ? <p className="package-market-note">正在加载目录…</p> : null}
      {syncing ? (
        <p className="package-market-note">正在同步完整目录，搜索和筛选随后会更完整。</p>
      ) : null}
      {stale ? <p className="package-market-note">目录可能不是最新。</p> : null}
      {!loading && !showInstalledOnly ? (
        <p className="package-market-note">共 {total} 个</p>
      ) : null}
      {error ? (
        <div className="package-market-error">
          <span>{error}</span>
          <button type="button" className="btn" onClick={() => void reload(page)}>
            重试
          </button>
        </div>
      ) : null}
      <div className="package-market-layout">
        <section className="package-market-list">
          {visibleItems.map((item, index) => (
            <button
              key={`${item.name}:${index}`}
              type="button"
              data-package-item={item.name}
              className={
                selected?.name === item.name
                  ? "package-market-item is-active"
                  : "package-market-item"
              }
              aria-pressed={selected?.name === item.name}
              onClick={() => {
                setSelectedName(item.name);
                if (window.matchMedia("(max-width: 1159px)").matches) {
                  requestAnimationFrame(() => document.querySelector<HTMLElement>(".package-market-detail")?.focus());
                }
              }}
            >
              <strong>{item.name}</strong>
              <span>{plainDescription(item.description) || "无简介"}</span>
              <small>
                {item.author || "未知作者"} · {item.downloadsMonthly}/月 ·{" "}
                {item.types.join(", ") || "未标注类型"}
                {item.installable ? "" : " · 仅可浏览"}
                {item.installed ? " · 已安装" : ""}
              </small>
            </button>
          ))}
          {visibleItems.length === 0 && !error && !loading ? (
            <p className="package-market-note">没有匹配的包。</p>
          ) : null}
          {showInstalledOnly || pageCount <= 1 ? null : (
          <div className="package-market-pager">
            <button
              type="button"
              className="btn"
              disabled={page <= 1 || loading}
              onClick={() => {
                const next = page - 1;
                setPage(next);
                void reload(next);
              }}
            >
              上一页
            </button>
            <span>
              {page} / {pageCount}
            </span>
            <button
              type="button"
              className="btn"
              disabled={page >= pageCount || loading}
              onClick={() => {
                const next = page + 1;
                setPage(next);
                void reload(next);
              }}
            >
              下一页
            </button>
          </div>
          )}
        </section>
        <aside className="package-market-detail" tabIndex={-1} aria-label="扩展详情">
          {selected && <button type="button" className="market-back" onClick={() => {
            document.querySelector<HTMLElement>(".package-market-item.is-active")?.focus();
          }}>返回列表</button>}
          {selected ? (
            <>
              <h2>{selected.name}</h2>
              <p>{selectedDescription || "无简介"}</p>
              <p>
                版本 {selected.version} · {selected.author || "未知作者"}
              </p>
              <p>类型：{selected.types.join(", ") || "未标注"}</p>
              {detailUncertain ? <p>类型可能不准</p> : null}
              {selected.types.length === 0 ? (
                <p>这个包没有标注类型。安装时会检查里面有没有技能、提示词或扩展，没有就不能装。</p>
              ) : null}
              {selectedInstalled?.enabled ? (
                <p className="market-tip">{usageHint(selectedInstalled)}</p>
              ) : null}
              {selected.npmUrl ? <p>npm：{selected.npmUrl}</p> : null}
              {selected.homepage ? <p>主页：{selected.homepage}</p> : null}
              {selected.installBlockReason ? (
                <p>{selected.installBlockReason}</p>
              ) : null}
              {selectedInstalled ? (
                <>
                  <p>
                    已安装 {selectedInstalled.version}
                    {selectedInstalled.enabled ? "，已启用" : "，已停用"}
                    {selectedInstalled.missing ? "，目录缺失" : ""}
                  </p>
                  {selectedInstalled.skills.length > 0 ? (
                    <p>
                      Skill：
                      {selectedInstalled.skills
                        .map((skill) => skill.name)
                        .join("、")}
                    </p>
                  ) : null}
                  {selectedInstalled.prompts.length > 0 ? (
                    <p>
                      Prompt：
                      {selectedInstalled.prompts
                        .map((prompt) => prompt.name)
                        .join("、")}
                    </p>
                  ) : null}
                  {(selectedInstalled.tools ?? []).length > 0 ? (
                    <p>
                      工具：
                      {selectedInstalled.tools.map((tool) => tool.name).join("、")}
                    </p>
                  ) : null}
                  {(selectedInstalled.commands ?? []).length > 0 ? (
                    <p>
                      命令：
                      {selectedInstalled.commands
                        .map((command) => command.name)
                        .join("、")}
                    </p>
                  ) : null}
                  <div className="package-market-actions">
                    {updateAvailable ? (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={() =>
                          void runAction(() =>
                            updatePackage(baseUrl, selected.name),
                          )
                        }
                      >
                        更新到 {selected.version}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        void runAction(() =>
                          selectedInstalled.enabled
                            ? disablePackage(baseUrl, selected.name)
                            : enablePackage(baseUrl, selected.name),
                        )
                      }
                    >
                      {selectedInstalled.enabled ? "停用" : "启用"}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        if (!window.confirm(`卸载 ${selected.name}？`)) {
                          return;
                        }
                        void runAction(() =>
                          uninstallPackage(baseUrl, selected.name),
                        );
                      }}
                    >
                      卸载
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  data-package-install={selected.name}
                  disabled={!selected.installable || busy}
                  onClick={() => {
                    if (
                      !window.confirm(
                        selected.types.includes("extension") ||
                          selected.types.length === 0
                          ? "这个包会在本机执行代码，请核对该包来源后再安装。"
                          : "第三方 skill 会指导模型，请核对该包来源后再安装。",
                      )
                    ) {
                      return;
                    }
                    void runAction(() => installPackage(baseUrl, selected.name));
                  }}
                >
                  {busy ? "安装中…" : "安装"}
                </button>
              )}
            </>
          ) : (
            <p>选择一个包查看详情。</p>
          )}
          <h3>已安装</h3>
          <div data-package-installed>
            {installed.length === 0 ? <p>还没有安装任何包。</p> : null}
            {installed.map((entry) => (
              <div key={entry.name} className="package-market-installed">
                <strong>{entry.name}</strong>
                <span>
                  {entry.version} · {entry.enabled ? "已启用" : "已停用"}
                  {entry.missing ? " · 目录缺失" : ""}
                </span>
                {entry.skills.length > 0 ? (
                  <small>
                    Skill：{entry.skills.map((skill) => skill.name).join("、")}
                  </small>
                ) : null}
                {entry.prompts.length > 0 ? (
                  <small>
                    Prompt：{entry.prompts.map((prompt) => prompt.name).join("、")}
                  </small>
                ) : null}
                {(entry.tools ?? []).length > 0 ? (
                  <small>
                    工具：{entry.tools.map((tool) => tool.name).join("、")}
                  </small>
                ) : null}
                {(entry.commands ?? []).length > 0 ? (
                  <small>
                    命令：{entry.commands.map((command) => command.name).join("、")}
                  </small>
                ) : null}
                {entry.warnings.length > 0 ? (
                  <small>{entry.warnings.join("；")}</small>
                ) : null}
                <div className="package-market-actions">
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      void runAction(() =>
                        entry.enabled
                          ? disablePackage(baseUrl, entry.name)
                          : enablePackage(baseUrl, entry.name),
                      )
                    }
                  >
                    {entry.enabled ? "停用" : "启用"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`卸载 ${entry.name}？`)) {
                        return;
                      }
                      void runAction(() => uninstallPackage(baseUrl, entry.name));
                    }}
                  >
                    卸载
                  </button>
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
