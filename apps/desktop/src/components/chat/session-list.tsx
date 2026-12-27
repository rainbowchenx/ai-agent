import { Archive, Download, Pencil, Pin, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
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
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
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
  const skipBlurSave = useRef(false);

  const visibleSessions = useMemo(
    () =>
      sessions.filter((session) =>
        showArchived ? Boolean(session.archived) : !session.archived,
      ),
    [sessions, showArchived],
  );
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

  return (
    <Glass as="aside" className="panel" material="regular" data-session-list="">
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
              <Button size="sm" data-session-create>
                新建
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
              {showArchived ? "没有已归档的会话" : "新建会话就能开始"}
            </li>
          ) : (
            visibleSessions.map((session) => {
              const selected = selectedSessionId === session.id;
              const editing = editingId === session.id;
              const running =
                runStatus === "running" &&
                (runSessionId ?? selectedSessionId) === session.id;
              return (
                <li key={session.id}>
                  <div
                    className={`session-row mb-1 ${selected ? "active" : ""}${
                      running ? " running" : ""
                    }`}
                    data-session-running={running ? "" : undefined}
                    data-session-pinned={session.pinned ? "" : undefined}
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
                        <div
                          className="session-item-id truncate font-mono"
                          title={session.id}
                        >
                          {session.id.slice(0, 8)}
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-session-item
                        data-session-id={session.id}
                        onClick={() => void selectSession(session.id)}
                        className={`session-item min-w-0 flex-1 rounded-md px-2 py-2 text-left text-sm ${
                          selected ? "active" : ""
                        }`}
                      >
                        <div className="truncate">
                          {session.pinned ? "置顶 · " : ""}
                          {session.title || "未命名会话"}
                        </div>
                        <div
                          className="session-item-id truncate font-mono"
                          title={session.id}
                        >
                          {session.id.slice(0, 8)}
                        </div>
                        {running ? (
                          <div className="session-running-label">
                            <span className="run-activity-dot" aria-hidden />
                            运行中
                          </div>
                        ) : null}
                      </button>
                    )}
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
    </Glass>
  );
}
