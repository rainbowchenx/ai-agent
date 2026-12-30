import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Blocks,
  Brain,
  CircleHelp,
  Layers,
  PanelLeft,
  Search,
  Settings,
  SquarePen,
  X,
} from "lucide-react";
import { useUiStore, type AppView } from "@/stores/ui-store";
import { useSessionStore } from "@/stores/session-store";
import { SessionList } from "../chat/session-list";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "../ui/dialog";

export function useNarrow(query: string) {
  const [matches, set] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const sync = () => set(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

export function SidebarToggle() {
  const toggle = useUiStore((s) => s.toggleSidebar);
  return (
    <button
      className="icon-action"
      data-sidebar-toggle
      title="切换侧栏"
      aria-label="切换侧栏"
      onClick={toggle}
    >
      <PanelLeft />
    </button>
  );
}

export function Splitter({ side }: { side: "nav" | "info" }) {
  const key = "agent2026.width." + side;
  const [min, max, initial] = side === "nav" ? [216, 300, 244] : [320, 400, 344];
  const clamp = (width: number) => Math.max(min, Math.min(max, width));
  const [value, set] = useState(() => clamp(Number(localStorage.getItem(key)) || initial));
  const start = useRef(0);
  useEffect(() => {
    document.documentElement.style.setProperty("--desk-" + side, value + "px");
  }, [side, value]);
  function commit(width: number) {
    localStorage.setItem(key, String(clamp(width)));
    set(clamp(width));
  }
  const sign = side === "nav" ? 1 : -1;
  return (
    <div
      className={"splitter splitter-" + side}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "nav" ? "调整导航宽度" : "调整详情宽度"}
      tabIndex={0}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onDoubleClick={() => commit(initial)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          commit(value + sign * (e.key === "ArrowRight" ? 8 : -8));
        }
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = value - sign * e.clientX;
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          set(clamp(start.current + sign * e.clientX));
      }}
      onPointerUp={(e) => commit(start.current + sign * e.clientX)}
    />
  );
}

const pages = [
  ["tools", "工具市场", Blocks],
  ["memory", "记忆系统", Brain],
  ["settings", "设置", Settings],
] as const;

export function WorkShell({ children }: { children: ReactNode }) {
  const view = useUiStore((s) => s.view);
  const go = useUiStore((s) => s.setView);
  const sidebar = useUiStore((s) => s.sidebarOpen);
  const drawer = useUiStore((s) => s.drawer);
  const close = useUiStore((s) => s.closeDrawer);
  const narrow = useNarrow("(max-width: 959px)");
  const open = narrow ? drawer : sidebar;
  const [mode, setMode] = useState<"commands" | "help" | null>(null);
  const [query, setQuery] = useState("");
  const sessions = useSessionStore((s) => s.sessions);
  const select = useSessionStore((s) => s.selectSession);
  const create = useSessionStore((s) => s.createAndSelect);
  const busy = useSessionStore((s) => s.creating || s.run.status === "running");
  const reading = useSessionStore((s) => s.reading);
  const pending = useSessionStore((s) =>
    s.run.items.some(
      (item) =>
        (item.kind === "permission" || item.kind === "ask_user") && item.status === "pending",
    ),
  );
  const nav = useRef<HTMLElement>(null);
  const title = pages.find(([id]) => id === view)?.[1];
  function navigate(page: AppView) {
    if (!go(page)) return false;
    setMode(null);
    return true;
  }
  function commands() {
    setQuery("");
    setMode("commands");
  }
  function newChat() {
    if (!navigate("workbench")) return;
    void create().then((ok) => {
      if (ok)
        requestAnimationFrame(() =>
          document.querySelector<HTMLTextAreaElement>("[data-composer-input]")?.focus(),
        );
    });
  }
  useEffect(() => {
    if (!narrow) close();
    if (!drawer || !narrow) return;
    const trigger = document.querySelector<HTMLButtonElement>("[data-sidebar-toggle]");
    nav.current?.querySelector("button")?.focus();
    return () => trigger?.focus();
  }, [drawer, narrow, close]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      if (e.key === "Escape" && drawer && !document.querySelector("[data-session-menu]")) close();
      if (!e.ctrlKey && !e.metaKey) return;
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        commands();
      }
      if (e.key.toLowerCase() === "f" && view === "workbench" && !reading && !drawer) {
        e.preventDefault();
        window.dispatchEvent(new Event("desk-find"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, drawer, close, reading]);
  const matches = (label: string) => label.toLowerCase().includes(query.trim().toLowerCase());
  const results =
    mode === "commands" ? sessions.filter((s) => matches(s.title || "未命名会话")) : [];
  return (
    <div className="desk" data-app-shell data-view={view}>
      {narrow && open && <button className="desk-shade" aria-label="关闭导航" onClick={close} />}
      {open && (
        <aside className="desk-nav" ref={nav} aria-label="主导航">
          <div className="desk-brand">
            <button data-nav="工作台" onClick={() => navigate("workbench")}>
              <Layers />
              Agent
            </button>
            {narrow && (
              <button className="icon-action" aria-label="关闭侧栏" onClick={close}>
                <X />
              </button>
            )}
          </div>
          <button
            className="nav-link"
            disabled={busy}
            title={busy ? "请等当前任务结束" : "新建会话"}
            onClick={newChat}
          >
            <SquarePen />
            新对话<kbd>Ctrl N</kbd>
          </button>
          <button className="nav-link" onClick={commands}>
            <Search />
            搜索会话<kbd>Ctrl K</kbd>
          </button>
          {pending && (
            <button
              className="nav-link attention"
              onClick={() => {
                if (!navigate("workbench")) return;
                useSessionStore.getState().returnToRun();
                useSessionStore.getState().setTracePanelOpen(false);
                useSessionStore.getState().setMainView("chat");
                requestAnimationFrame(() =>
                  document
                    .querySelector("[data-pending-action]")
                    ?.scrollIntoView({ block: "center" }),
                );
              }}
            >
              有请求待处理
            </button>
          )}
          <SessionList />
          <nav className="desk-bottom">
            {pages.map(([id, label, Icon]) => (
              <button
                className="nav-link"
                key={id}
                data-nav={label}
                aria-current={view === id ? "page" : undefined}
                onClick={() => navigate(id)}
              >
                <Icon />
                {label}
              </button>
            ))}
            <button className="nav-link" onClick={() => setMode("help")}>
              <CircleHelp />
              使用帮助
            </button>
          </nav>
          {!narrow && <Splitter side="nav" />}
        </aside>
      )}
      <main className="desk-main" inert={narrow && open}>
        {view !== "workbench" && (
          <header className="desk-head">
            <SidebarToggle />
            <h1>{title}</h1>
            <button className="back-link" onClick={() => navigate("workbench")}>
              返回对话{pending ? " · 待处理" : ""}
            </button>
          </header>
        )}
        {children}
      </main>
      <Dialog
        open={mode !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setMode(null);
        }}
      >
        <DialogContent>
          <DialogTitle>{mode === "commands" ? "搜索会话与操作" : "使用帮助"}</DialogTitle>
          <DialogDescription>
            Ctrl K 搜索 · Ctrl N 新建 · Ctrl F 对话内查找 · Ctrl . 停止
          </DialogDescription>
          {mode === "commands" ? (
            <>
              <input
                autoFocus
                className="desk-search"
                aria-label="搜索会话与操作"
                placeholder="输入标题或操作"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing)
                    document
                      .querySelector<HTMLButtonElement>(".desk-results button:not(:disabled)")
                      ?.click();
                }}
              />
              <div className="desk-results">
                {!results.length && !matches("新对话") && !pages.some(([, label]) => matches(label)) && (
                  <p role="status" className="p-3 text-sm text-muted-foreground">未找到匹配的会话或操作，请换个关键词。</p>
                )}
                {results.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      if (navigate("workbench")) void select(item.id);
                    }}
                  >
                    {item.archived && "已归档 · "}
                    {item.title || "未命名会话"}
                  </button>
                ))}
                {matches("新对话") && (
                  <button onClick={newChat} disabled={busy}>
                    新对话
                  </button>
                )}
                {pages.map(
                  ([id, label]) =>
                    matches(label) && (
                      <button key={id} onClick={() => navigate(id)}>
                        {label}
                      </button>
                    ),
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3 text-sm">
              <p>输入 @ 查找工作区文件，输入 / 查看命令、技能和提示词。Shift + Enter 换行。</p>
              <p>执行中发送可立即补充要求，也可选择结束后发送。查看其他会话不会停止任务。</p>
              <p>连接异常时先在设置中核对模型和密钥，再查看工作区授权。草稿只保留到退出应用。</p>
              <button className="nav-link" onClick={() => navigate("settings")}>
                打开设置
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
