import { useUiStore } from "@/stores/ui-store";
import { Ellipsis, FilePlus2 } from "lucide-react";
import { Archive, Download, Pencil, Pin, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Glass } from "open-glass-ui";
import { useSessionStore } from "@/stores/session-store";

export function SessionList() {
  const sessions = useSessionStore((s) => s.sessions);
  const modern = useUiStore((s) => s.modern);
  const go = useUiStore((s) => s.setView);
  const selectedSessionId = useSessionStore((s) => s.reading?.id ?? s.selectedSessionId);
  const runStatus = useSessionStore((s) => s.run.status);
  const runSessionId = useSessionStore((s) => s.run.sessionId);
  const selectSession = useSessionStore((s) => s.selectSession);
  const createAndSelect = useSessionStore((s) => s.createAndSelect);
  const renameSession = useSessionStore((s) => s.renameSession);
  const pinSession = useSessionStore((s) => s.pinSession);
  const archiveSession = useSessionStore((s) => s.archiveSession);
  const exportSession = useSessionStore((s) => s.exportSession);
  const deleteSession = useSessionStore((s) => s.deleteSession);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [menu, setMenu] = useState<{
    sessionId: string;
    x: number;
    y: number;
  } | null>(null);
  const skipBlurSave = useRef(false);

  useEffect(() => {
    if (!menu) {
      return;
    }
    const trigger = document.activeElement as HTMLElement | null;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        trigger?.focus();
        close();
      }
    };
    const timer = window.setTimeout(() => {
      document.querySelector<HTMLButtonElement>("[data-session-menu] button")?.focus();
      window.addEventListener("click", close);
    }, 0);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const visibleSessions = useMemo(
    () =>
      sessions.filter((session) =>
        showArchived ? Boolean(session.archived) : !session.archived,
      ),
    [sessions, showArchived],
  );
  const group = (session: typeof sessions[number]) =>
    session.pinned ? "置顶" : session.workspaceRoot || "其他会话";
  const groups = new Map<string, typeof sessions>();
  for (const session of visibleSessions) {
    const name = group(session);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(session);
  }
  const ordered = modern ? Array.from(groups.values()).flat() : visibleSessions;
  const pendingDelete = sessions.find((session) => session.id === pendingDeleteId);

  const startRename = (sessionId: string, currentTitle?: string) => {
    skipBlurSave.current = false;
    setEditingId(sessionId);
    setDraftTitle(currentTitle ?? "");
  };

  const cancelRename = () => {
    skipBlurSave.current = true;
    setEditingId(null);
    setDraftTitle("");
  };

  const saveRename = async (sessionId: string) => {
    if (skipBlurSave.current) {
      skipBlurSave.current = false;
      return;
    }
    const ok = await renameSession(sessionId, draftTitle);
    if (!ok) {
      return;
    }
    setEditingId(null);
    setDraftTitle("");
  };

  const content = <>
      <div className="panel-header">
        <h2 className="panel-title">{showArchived ? "已归档" : "会话"}</h2>
        <div className="session-list-header-actions">
          <button
            type="button"
            className={`session-archive-toggle${showArchived ? " active" : ""}`}
            data-session-show-archived
            aria-pressed={showArchived}
            onClick={() => setShowArchived((value) => !value)}
          >
            {showArchived ? "返回" : "已归档"}
          </button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" title="新建并命名" aria-label="新建并命名" disabled={runStatus === "running"} data-session-create>
                {modern ? <FilePlus2 /> : "新建"}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>新建会话</DialogTitle>
                <DialogDescription>可以不填标题，创建后就能开始对话。</DialogDescription>
              </DialogHeader>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="会话标题"
                data-session-title-input
              />
              <DialogFooter>
                <Button
                  onClick={() => {
                    if (!go("workbench")) return;
                    void createAndSelect(title.trim() || undefined).then(
                      (ok) => {
                        if (!ok) {
                          return;
                        }
                        setTitle("");
                        setOpen(false);
                        setShowArchived(false);
                      },
                    );
                  }}
                >
                  创建
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
      <ScrollArea className="flex-1">
        <ul className="p-2">
          {visibleSessions.length === 0 ? (
            <li className="px-2 py-6 text-center text-xs text-muted-foreground">
              {showArchived ? "没有已归档的会话" : "发送消息后，会话会显示在这里"}
            </li>
          ) : (
            ordered.map((session, index) => {
              const selected = selectedSessionId === session.id;
              const editing = editingId === session.id;
              const running =
                runStatus === "running" &&
                (runSessionId ?? selectedSessionId) === session.id;
              return (
                <li key={session.id}>
                  {modern && (index === 0 || group(session) !== group(ordered[index-1])) &&
                    <div className="project-label" title={group(session)}>
                      {group(session).split(/[\\/]/).filter(Boolean).pop() || group(session)}
                    </div>}
                  <div
                    className={`session-row mb-1 ${selected ? "active" : ""}${
                      running ? " running" : ""
                    }`}
                    data-session-running={running ? "" : undefined}
                    data-session-pinned={session.pinned ? "" : undefined}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      if (!modern) void selectSession(session.id);
                      setMenu({
                        sessionId: session.id,
                        x: event.clientX,
                        y: event.clientY,
                      });
                    }}
                  >
                    {editing ? (
                      <div className="session-item min-w-0 flex-1 rounded-md px-2 py-2 text-left text-sm">
                        <Input
                          value={draftTitle}
                          onChange={(e) => setDraftTitle(e.target.value)}
                          data-session-rename-input
                          autoFocus
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              skipBlurSave.current = true;
                              void renameSession(session.id, draftTitle).then(
                                (ok) => {
                                  if (!ok) {
                                    skipBlurSave.current = false;
                                    return;
                                  }
                                  setEditingId(null);
                                  setDraftTitle("");
                                },
                              );
                            }
                            if (event.key === "Escape") {
                              event.preventDefault();
                              cancelRename();
                            }
                          }}
                          onBlur={() => {
                            void saveRename(session.id);
                          }}
                        />
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-session-item
                        data-session-id={session.id}
                        title={session.title || "未命名会话"}
                        onClick={() => { if (go("workbench")) void selectSession(session.id); }}
                        className={`session-item min-w-0 flex-1 rounded-md px-2 py-2 text-left text-sm ${
                          selected ? "active" : ""
                        }`}
                      >
                        <div className="truncate">
                          {session.pinned ? "置顶 · " : ""}
                          {session.title || "未命名会话"}
                        </div>
                        {running ? (
                          <div className="session-running-label">
                            <span className="run-activity-dot" aria-hidden />
                            运行中
                          </div>
                        ) : null}
                      </button>
                    )}
                    {modern && !editing && <button aria-label="会话操作" className="row-more" onClick={(event) => {
                      const box = event.currentTarget.getBoundingClientRect();
                      setMenu({ sessionId: session.id, x: box.left, y: box.bottom });
                    }}><Ellipsis /></button>}
                    <div className="session-row-actions">
                      <button
                        type="button"
                        className={`session-row-action${session.pinned ? " active" : ""}`}
                        data-session-pin
                        aria-label={session.pinned ? "取消置顶" : "置顶"}
                        onClick={(event) => {
                          event.stopPropagation();
                          void pinSession(session.id, !session.pinned);
                        }}
                      >
                        <Pin />
                      </button>
                      <button
                        type="button"
                        className="session-row-action"
                        data-session-export
                        aria-label="导出"
                        onClick={(event) => {
                          event.stopPropagation();
                          void exportSession(session.id);
                        }}
                      >
                        <Download />
                      </button>
                      <button
                        type="button"
                        className="session-row-action"
                        data-session-rename
                        aria-label="重命名"
                        onClick={(event) => {
                          event.stopPropagation();
                          startRename(session.id, session.title);
                        }}
                      >
                        <Pencil />
                      </button>
                      <button
                        type="button"
                        className="session-row-action"
                        data-session-archive
                        aria-label={session.archived ? "取消归档" : "归档"}
                        onClick={(event) => {
                          event.stopPropagation();
                          void archiveSession(session.id, !session.archived);
                        }}
                      >
                        <Archive />
                      </button>
                      <button
                        type="button"
                        className="session-row-action"
                        data-session-delete
                        aria-label="删除"
                        onClick={(event) => {
                          event.stopPropagation();
                          setPendingDeleteId(session.id);
                        }}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })
          )}
        </ul>
      </ScrollArea>
      <Dialog
        open={pendingDeleteId !== null}
        onOpenChange={(next) => {
          if (!next) {
            setPendingDeleteId(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除会话</DialogTitle>
            <DialogDescription>
              确定删除「{pendingDelete?.title || "未命名会话"}」？删除后不能恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setPendingDeleteId(null)}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              data-session-delete-confirm
              onClick={() => {
                const id = pendingDeleteId;
                if (!id) {
                  return;
                }
                void deleteSession(id).then((ok) => {
                  if (ok || useSessionStore.getState().error) {
                    setPendingDeleteId(null);
                  }
                });
              }}
            >
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {menu ? createPortal(
        <div
          className="session-menu"
          data-session-menu
          style={{ left: Math.min(menu.x, window.innerWidth - 180), top: Math.min(menu.y, window.innerHeight - 236) }}
          role="menu"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const current = sessions.find((item) => item.id === menu.sessionId);
              startRename(menu.sessionId, current?.title);
              setMenu(null);
            }}
          >
            重命名
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const current = sessions.find((item) => item.id === menu.sessionId);
              void pinSession(menu.sessionId, !current?.pinned);
              setMenu(null);
            }}
          >
            {sessions.find((item) => item.id === menu.sessionId)?.pinned
              ? "取消置顶"
              : "置顶"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              void exportSession(menu.sessionId);
              setMenu(null);
            }}
          >
            导出
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const current = sessions.find((item) => item.id === menu.sessionId);
              void archiveSession(menu.sessionId, !current?.archived);
              setMenu(null);
            }}
          >
            {sessions.find((item) => item.id === menu.sessionId)?.archived
              ? "取消归档"
              : "归档"}
          </button>
          <button
            type="button"
            role="menuitem"
            data-session-delete
            onClick={() => {
              setPendingDeleteId(menu.sessionId);
              setMenu(null);
            }}
          >
            删除
          </button>
        </div>,
        document.body,
      ) : null}
    </>;
  return modern ? <aside className="panel" data-session-list="">{content}</aside> :
    <Glass as="aside" className="panel" material="regular" data-session-list="">{content}</Glass>;
}
