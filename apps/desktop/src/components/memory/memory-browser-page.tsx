import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  MemoryItemView,
  MemorySearchHit,
  MemoryTreeNode,
} from "@agent2026/shared";
import {
  deleteMemoryItem,
  fetchMemoryItem,
  fetchMemoryTree,
  searchMemory,
} from "@/lib/api";
import { Glass } from "open-glass-ui";
import { useSessionStore } from "@/stores/session-store";
import { useUiStore } from "@/stores/ui-store";

const CONTENT_DISPLAY_LIMIT = 200_000;
const MEMORY_ROOT_URI = "viking://~/memories/";

type RightMode = "dir" | "item" | "search";

type ApiError = Error & { status?: number; reason?: string };

function isApiError(err: unknown): err is ApiError {
  return err instanceof Error;
}

function isMemoryTreeRoot(uri: string | undefined): boolean {
  if (!uri) {
    return true;
  }
  return uri.replace(/\/+$/, "") === MEMORY_ROOT_URI.replace(/\/+$/, "");
}

/** Parent under viking://; `undefined` means navigate to MEMORY root via `loadTree()`. */
function parentMemoryTreeUri(uri: string): string | undefined {
  const trimmed = uri.replace(/\/+$/, "");
  const rootTrimmed = MEMORY_ROOT_URI.replace(/\/+$/, "");
  if (trimmed === rootTrimmed) {
    return undefined;
  }
  const slash = trimmed.lastIndexOf("/");
  if (slash < 0) {
    return undefined;
  }
  const parentTrimmed = trimmed.slice(0, slash);
  if (
    parentTrimmed.length < rootTrimmed.length ||
    (parentTrimmed !== rootTrimmed &&
      !parentTrimmed.startsWith(`${rootTrimmed}/`))
  ) {
    return undefined;
  }
  if (parentTrimmed === rootTrimmed) {
    return undefined;
  }
  return `${parentTrimmed}/`;
}

function truncateContent(content: string): {
  text: string;
  truncated: boolean;
} {
  if (content.length <= CONTENT_DISPLAY_LIMIT) {
    return { text: content, truncated: false };
  }
  return {
    text: content.slice(0, CONTENT_DISPLAY_LIMIT),
    truncated: true,
  };
}

export function MemoryBrowserPage() {
  const enabled = useSessionStore((s) => s.config?.mcpServers?.openviking?.enabled);
  const baseUrl = useSessionStore((s) => s.baseUrl);
  const setView = useUiStore((s) => s.setView);
  const setSettingsSection = useUiStore((s) => s.setSettingsSection);

  const [treeUri, setTreeUri] = useState<string | undefined>(undefined);
  const [nodes, setNodes] = useState<MemoryTreeNode[]>([]);
  const [ovUnavailable, setOvUnavailable] = useState(false);
  const [ovReason, setOvReason] = useState<string | undefined>();

  const [rightMode, setRightMode] = useState<RightMode>("dir");
  const [selectedItem, setSelectedItem] = useState<MemoryItemView | null>(null);
  const [dirPreviewNodes, setDirPreviewNodes] = useState<MemoryTreeNode[]>([]);

  const [searchInput, setSearchInput] = useState("");
  const [searchHits, setSearchHits] = useState<MemorySearchHit[]>([]);
  const [searchQueryLabel, setSearchQueryLabel] = useState("");

  const [loading, setLoading] = useState(false);
  const [headerStatus, setHeaderStatus] = useState<string | null>(null);
  const [rightError, setRightError] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState(false);

  const loadTree = useCallback(
    async (uri?: string, opts?: { asDirPreview?: boolean }) => {
      if (!baseUrl) {
        return;
      }
      setLoading(true);
      setHeaderStatus("加载中…");
      setRightError(null);
      try {
        const view = await fetchMemoryTree(baseUrl, uri);
        setOvUnavailable(false);
        setOvReason(undefined);
        setTreeUri(view.uri);
        setNodes(view.nodes);
        if (opts?.asDirPreview !== false) {
          setDirPreviewNodes(view.nodes);
          setRightMode("dir");
          setSelectedItem(null);
        }
        setHeaderStatus(null);
      } catch (err) {
        if (isApiError(err) && err.status === 503) {
          setOvUnavailable(true);
          setOvReason(err.reason);
          setNodes([]);
          setDirPreviewNodes([]);
          setHeaderStatus(null);
          return;
        }
        const message = isApiError(err) ? err.message : "加载树失败";
        setHeaderStatus(message);
        setRightError(message);
      } finally {
        setLoading(false);
      }
    },
    [baseUrl],
  );

  useEffect(() => {
    if (!baseUrl) {
      return;
    }
    void loadTree();
  }, [baseUrl, loadTree]);

  const openDir = (uri: string) => {
    void loadTree(uri, { asDirPreview: true });
  };

  const goUp = () => {
    if (!treeUri || isMemoryTreeRoot(treeUri)) {
      return;
    }
    const parent = parentMemoryTreeUri(treeUri);
    if (parent === undefined) {
      void loadTree();
      return;
    }
    void loadTree(parent, { asDirPreview: true });
  };

  const openFile = async (uri: string) => {
    if (!baseUrl) {
      return;
    }
    setLoading(true);
    setRightError(null);
    setHeaderStatus("读取中…");
    try {
      const item = await fetchMemoryItem(baseUrl, uri);
      setSelectedItem(item);
      setRightMode("item");
      setHeaderStatus(null);
    } catch (err) {
      const message = isApiError(err) ? err.message : "读取失败";
      setRightError(message);
      setHeaderStatus(message);
    } finally {
      setLoading(false);
    }
  };

  const onNodeClick = (node: MemoryTreeNode) => {
    if (node.kind === "dir") {
      openDir(node.uri);
      return;
    }
    if (node.kind === "file") {
      void openFile(node.uri);
      return;
    }
    // unknown: try as file if it looks like one, else treat as dir
    if (node.name.includes(".")) {
      void openFile(node.uri);
    } else {
      openDir(node.uri);
    }
  };

  const onSearchSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!baseUrl) {
      return;
    }
    const query = searchInput.trim();
    if (!query) {
      return;
    }
    setLoading(true);
    setRightError(null);
    setHeaderStatus("搜索中…");
    try {
      const view = await searchMemory(baseUrl, query);
      setSearchHits(view.hits);
      setSearchQueryLabel(view.query);
      setRightMode("search");
      setSelectedItem(null);
      setHeaderStatus(
        view.hits.length === 0
          ? `无结果（${view.source}）`
          : `找到 ${view.hits.length} 条`,
      );
    } catch (err) {
      if (isApiError(err) && err.status === 503) {
        setOvUnavailable(true);
        setOvReason(err.reason);
        setHeaderStatus(null);
        return;
      }
      const message = isApiError(err) ? err.message : "搜索失败";
      setRightError(message);
      setHeaderStatus(message);
    } finally {
      setLoading(false);
    }
  };

  const onForget = async (uri: string) => {
    if (!baseUrl || forgetting) {
      return;
    }
    if (!window.confirm(`确定遗忘？\n${uri}`)) {
      return;
    }
    setForgetting(true);
    setRightError(null);
    setHeaderStatus("遗忘中…");
    try {
      await deleteMemoryItem(baseUrl, uri);
      setSelectedItem(null);
      setSearchHits((hits) => hits.filter((h) => h.uri !== uri));
      await loadTree(treeUri, { asDirPreview: true });
      setHeaderStatus("已遗忘");
    } catch (err) {
      const message = isApiError(err) ? err.message : "遗忘失败";
      setRightError(message);
      setHeaderStatus(message);
    } finally {
      setForgetting(false);
    }
  };

  const openSettings = () => {
    setSettingsSection("section-memory");
    setView("settings");
  };

  if (ovUnavailable) {
    return (
      <div className="memory-browser">
        <div className="memory-browser-empty">
          <h1>{enabled ? "长期记忆暂不可用" : "尚未启用长期记忆"}</h1>
          <p>{enabled ? "暂时无法连接 OpenViking，请检查服务状态。" : "启用后可跨会话检索已保存的内容。关闭时仍可正常对话。"}</p>
          {enabled && ovReason && ovReason !== "openviking_unavailable" && <p className="memory-browser-muted">{ovReason}</p>}
          <button
            type="button"
            className="btn btn-primary"
            onClick={openSettings}
          >
            打开长期记忆设置
          </button>
          {enabled && <button type="button" className="back-link" disabled={loading}
            onClick={() => void loadTree()}>{loading ? "正在连接…" : "重新连接"}</button>}
          {rightError && <p role="alert">{rightError}</p>}
        </div>
      </div>
    );
  }

  const display =
    selectedItem != null ? truncateContent(selectedItem.content) : null;

  return (
    <div className="memory-browser">
      <Glass as="div" className="memory-browser-toolbar" material="regular">
        <h1 className="memory-browser-title">记忆系统</h1>
        <form className="memory-browser-search" onSubmit={onSearchSubmit}>
          <input
            className="text-input"
            type="search"
            placeholder="搜索记忆…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            disabled={!baseUrl || loading}
            aria-label="搜索记忆"
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={!baseUrl || loading || !searchInput.trim()}
          >
            搜索
          </button>
        </form>
        {headerStatus ? (
          <span className="memory-browser-status" role="status">
            {headerStatus}
          </span>
        ) : null}
      </Glass>

      <div className="memory-browser-split">
        <Glass as="nav" className="memory-browser-tree" material="regular" aria-label="记忆目录树">
          {!isMemoryTreeRoot(treeUri) ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm memory-browser-tree-up"
              onClick={goUp}
              disabled={loading}
            >
              返回上级
            </button>
          ) : null}
          {treeUri ? (
            <div className="memory-browser-tree-path" title={treeUri}>
              {treeUri}
            </div>
          ) : null}
          {nodes.length === 0 && !loading ? (
            <p className="memory-browser-muted memory-browser-tree-empty">
              暂无记忆；对话结束后自动提炼会写入此处
            </p>
          ) : (
            <ul className="memory-browser-tree-list">
              {nodes.map((node) => (
                <li key={node.uri}>
                  <button
                    type="button"
                    className="memory-browser-tree-item"
                    onClick={() => onNodeClick(node)}
                    disabled={loading}
                    title={node.uri}
                  >
                    <span
                      className="memory-browser-tree-kind"
                      data-kind={node.kind}
                    >
                      {node.kind === "dir"
                        ? "dir"
                        : node.kind === "file"
                          ? "file"
                          : "?"}
                    </span>
                    <span className="memory-browser-tree-name">{node.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Glass>

        <main className="memory-browser-main">
          {rightError ? (
            <p className="memory-browser-error" role="alert">
              {rightError}
            </p>
          ) : null}
          {selectedItem == null && rightMode !== "search" ? (
            <p className="memory-browser-muted">先从左侧选一条记忆。</p>
          ) : null}

          {rightMode === "dir" ? (
            dirPreviewNodes.length === 0 ? (
              <p className="memory-browser-muted">
                暂无记忆；对话结束后自动提炼会写入此处
              </p>
            ) : (
              <ul className="memory-browser-child-list">
                {dirPreviewNodes.map((node) => (
                  <li key={node.uri}>
                    <button
                      type="button"
                      className="memory-browser-child-item"
                      onClick={() => onNodeClick(node)}
                      disabled={loading}
                    >
                      <strong>{node.name}</strong>
                      <span className="memory-browser-muted">{node.kind}</span>
                      {node.preview ? (
                        <span className="memory-browser-preview">
                          {node.preview}
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : null}

          {rightMode === "search" ? (
            <div className="memory-browser-search-results">
              <p className="memory-browser-muted">
                搜索「{searchQueryLabel}」· {searchHits.length} 条
              </p>
              {searchHits.length === 0 ? (
                <p>无命中</p>
              ) : (
                <ul className="memory-browser-hit-list">
                  {searchHits.map((hit, index) => (
                    <li key={`${hit.uri ?? hit.title}-${index}`}>
                      <button
                        type="button"
                        className="memory-browser-hit-item"
                        disabled={!hit.uri || loading}
                        onClick={() => {
                          if (hit.uri) {
                            void openFile(hit.uri);
                          }
                        }}
                      >
                        <strong>{hit.title}</strong>
                        {hit.uri ? (
                          <span className="memory-browser-muted">{hit.uri}</span>
                        ) : null}
                        <span className="memory-browser-preview">
                          {hit.snippet}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          {rightMode === "item" && selectedItem ? (
            <div className="memory-browser-item">
              <div className="memory-browser-item-header">
                <code className="memory-browser-item-uri">{selectedItem.uri}</code>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={forgetting || loading}
                  onClick={() => void onForget(selectedItem.uri)}
                >
                  {forgetting ? "遗忘中…" : "遗忘"}
                </button>
              </div>
              {display?.truncated ? (
                <p className="memory-browser-muted">
                  内容过长，已截断至 {CONTENT_DISPLAY_LIMIT.toLocaleString()}{" "}
                  字符
                </p>
              ) : null}
              <pre className="memory-browser-content">{display?.text}</pre>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}
