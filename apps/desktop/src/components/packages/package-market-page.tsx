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
  installPackage,
  uninstallPackage,
} from "@/lib/api";
import { useSessionStore } from "@/stores/session-store";

const TYPES: Array<{ id: "" | PackageResourceType; label: string }> = [
  { id: "", label: "全部" },
  { id: "skill", label: "Skill" },
  { id: "prompt", label: "Prompt" },
  { id: "extension", label: "Extension" },
  { id: "theme", label: "Theme" },
];

export function PackageMarketPage() {
  const baseUrl = useSessionStore((s) => s.baseUrl);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<"" | PackageResourceType>("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<CatalogPackage[]>([]);
  const [total, setTotal] = useState(0);
  const [stale, setStale] = useState(false);
  const [installed, setInstalled] = useState<InstalledPackage[]>([]);
  const [selectedName, setSelectedName] = useState("");
  const request = useRef(0);
  const selected = items.find((item) => item.name === selectedName) ?? items[0];
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function reload(nextPage = page) {
    if (!baseUrl) {
      return;
    }
    const ticket = ++request.current;
    setError("");
    try {
      const [catalog, local] = await Promise.all([
        fetchPackageCatalog(baseUrl, {
          q: query,
          type: type || undefined,
          page: nextPage,
        }),
        fetchInstalledPackages(baseUrl),
      ]);
      if (ticket !== request.current) return;
      setItems(catalog.items);
      setTotal(catalog.total);
      setStale(Boolean(catalog.stale));
      setInstalled(local.packages);
    } catch (err) {
      if (ticket !== request.current) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    void reload(1);
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl, type]);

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

  return (
    <div className="package-market-page" data-package-market>
      <header className="package-market-header">
        <h1>工具市场</h1>
        <p>浏览 Pi 扩展。支持安装提供技能或提示词的 npm 包。</p>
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
          {TYPES.map((item) => (
            <button
              key={item.label}
              type="button"
              className={type === item.id ? "btn btn-primary" : "btn"}
              aria-pressed={type === item.id}
              onClick={() => setType(item.id)}
            >
              {item.label}
            </button>
          ))}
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
      {stale ? <p className="package-market-note">目录可能不是最新。</p> : null}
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
          {items.map((item) => (
            <button
              key={item.name}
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
              <span>{item.description || "无简介"}</span>
              <small>
                {item.author || "未知作者"} · {item.downloadsMonthly}/月 ·{" "}
                {item.types.join(", ") || "package"}
                {item.installed ? " · 已安装" : ""}
              </small>
            </button>
          ))}
          {items.length === 0 && !error ? (
            <p className="package-market-note">没有匹配的包。</p>
          ) : null}
          {pageCount > 1 && <div className="package-market-pager">
            <button
              type="button"
              className="btn"
              disabled={page <= 1}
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
              disabled={page >= pageCount}
              onClick={() => {
                const next = page + 1;
                setPage(next);
                void reload(next);
              }}
            >
              下一页
            </button>
          </div>}
        </section>
        <aside className="package-market-detail" tabIndex={-1} aria-label="扩展详情">
          {selected && <button type="button" className="market-back" onClick={() => {
            document.querySelector<HTMLElement>(".package-market-item.is-active")?.focus();
          }}>返回列表</button>}
          {selected ? (
            <>
              <h2>{selected.name}</h2>
              <p>{selected.description || "无简介"}</p>
              <p>
                版本 {selected.version} · {selected.author || "未知作者"}
              </p>
              <p>类型：{selected.types.join(", ") || "未标注"}</p>
              {selected.installBlockReason ? (
                <p>{selected.installBlockReason}</p>
              ) : null}
              {selected.installed ? (
                <p>
                  已安装 {selected.installed.version}
                  {selected.installed.enabled ? "，已启用" : "，已停用"}
                </p>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  data-package-install={selected.name}
                  disabled={!selected.installable || busy}
                  onClick={() => {
                    if (
                      !window.confirm(
                        "第三方 skill 会指导模型，请核对该包来源后再安装。",
                      )
                    ) {
                      return;
                    }
                    void runAction(() => installPackage(baseUrl, selected.name));
                  }}
                >
                  安装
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
