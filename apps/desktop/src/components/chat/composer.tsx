import { ImagePlus, Paperclip } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Glass } from "open-glass-ui";
import { Button } from "@/components/ui/button";
import {
  fileToAttachment,
  validateComposerImages,
  type ComposerImage,
} from "@/lib/composer-images";
import { canShowCompact, countUserTurns } from "@/lib/compact-context";
import { canShowContinue } from "@/lib/continue-run";
import { useSessionStore } from "@/stores/session-store";

function toWorkspaceRelative(
  filePath: string,
  workspaceRoot: string,
): string | null {
  const normalize = (value: string) =>
    value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const file = normalize(filePath);
  const root = normalize(workspaceRoot);
  if (file === root) {
    return ".";
  }
  if (!file.startsWith(`${root}/`)) {
    return null;
  }
  return filePath
    .slice(workspaceRoot.length)
    .replace(/^[\\/]/, "")
    .replace(/\\/g, "/");
}

export function Composer() {
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
  const status = useSessionStore((s) => s.run.status);
  const runId = useSessionStore((s) => s.run.runId);
  const sendMessage = useSessionStore((s) => s.sendMessage);
  const sendFollowUp = useSessionStore((s) => s.sendFollowUp);
  const sendContinue = useSessionStore((s) => s.sendContinue);
  const compactCurrentSession = useSessionStore((s) => s.compactCurrentSession);
  const compacting = useSessionStore((s) => s.compacting);
  const compactLockedTurns = useSessionStore((s) => s.compactLockedTurns);
  const items = useSessionStore((s) => s.run.items);
  const sessions = useSessionStore((s) => s.sessions);
  const selectedWorkspace = sessions.find(
    (item) => item.id === selectedSessionId,
  )?.workspaceRoot;
  const sessionRuns = useSessionStore((s) => s.sessionRuns);
  const stopCurrentRun = useSessionStore((s) => s.stopCurrentRun);
  const interrupt = useSessionStore((s) => s.interrupt);
  const confirmInterruptContinue = useSessionStore(
    (s) => s.confirmInterruptContinue,
  );
  const [value, setValue] = useState("");
  const [images, setImages] = useState<ComposerImage[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const running = status === "running";
  const userTurnCount = countUserTurns(items);
  const canContinue =
    !compacting &&
    canShowContinue({
      selectedSessionId,
      status,
      latestRunStatus: sessionRuns[0]?.status,
    });
  const canCompact = canShowCompact({
    selectedSessionId,
    status,
    userTurnCount,
    compacting,
    compactLocked:
      compactLockedTurns !== null && userTurnCount <= compactLockedTurns,
  });

  function payloadImages() {
    return images.map(({ mimeType, data }) => ({ mimeType, data }));
  }

  function canSend() {
    return Boolean(selectedSessionId) && (value.trim().length > 0 || images.length > 0);
  }

  async function onPickFiles(fileList: FileList | null) {
    if (!fileList) {
      return;
    }
    try {
      const next = [...images];
      for (const file of Array.from(fileList)) {
        next.push(await fileToAttachment(file));
      }
      const error = validateComposerImages(next);
      if (error) {
        useSessionStore.setState({ error });
        return;
      }
      setImages(next);
      useSessionStore.setState({ error: null });
    } catch (err) {
      useSessionStore.setState({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function clearComposer() {
    setValue("");
    setImages([]);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSend()) {
      return;
    }
    if (running && !runId) {
      return;
    }
    if (!sendMessage(value, payloadImages())) {
      return;
    }
    clearComposer();
  }

  function onFollowUp() {
    if (!canSend() || !running) {
      return;
    }
    if (running && !runId) {
      return;
    }
    if (!sendFollowUp(value, payloadImages())) {
      return;
    }
    clearComposer();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <Glass as="div" className="composer-dock" material="regular">
    <form
      data-composer
      onSubmit={onSubmit}
      className="composer-form"
    >
      {interrupt ? (
        <div
          className="flex min-w-0 flex-wrap items-center gap-2 text-sm"
          data-interrupt-banner
        >
          <span>
            上次运行已中断（
            {interrupt.reason === "disconnected"
              ? "连接断开"
              : interrupt.reason === "stopped"
                ? "已停止"
                : "出错"}
            ）。确认后从最近可靠位置继续。
          </span>
          <Button
            type="button"
            data-interrupt-confirm
            onClick={() => {
              confirmInterruptContinue();
              sendContinue();
            }}
          >
            确认并继续
          </Button>
        </div>
      ) : null}
      {!interrupt && (canContinue || canCompact) ? (
        <div className="flex min-w-0 items-center gap-2">
          {canContinue ? (
            <Button
              type="button"
              data-continue-run
              onClick={() => {
                sendContinue();
              }}
            >
              继续
            </Button>
          ) : null}
          {canCompact ? (
            <Button
              type="button"
              variant="secondary"
              data-compact-context
              onClick={() => {
                void compactCurrentSession();
              }}
            >
              压缩上下文
            </Button>
          ) : null}
        </div>
      ) : null}
      {images.length > 0 ? (
        <div className="composer-previews">
          {images.map((image, index) => (
            <button
              key={`${image.name}-${index}`}
              type="button"
              className="composer-preview"
              onClick={() =>
                setImages((current) => current.filter((_, i) => i !== index))
              }
            >
              <img
                alt={image.name}
                src={`data:${image.mimeType};base64,${image.data}`}
              />
            </button>
          ))}
        </div>
      ) : null}
      <div className="composer-shell">
        <textarea
          data-composer-input
          className="composer-input"
          rows={2}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={!selectedSessionId}
          placeholder={selectedSessionId ? "发给 Agent… Enter 发送，Shift+Enter 换行" : "先新建或选择会话"}
        />
        <div className="composer-toolbar">
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            hidden
            onChange={(event) => {
              void onPickFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="icon"
            data-composer-attach
            aria-label="附图"
            disabled={!selectedSessionId}
            onClick={() => fileRef.current?.click()}
          >
            <ImagePlus aria-hidden />
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            data-composer-pick-files
            aria-label="选文件"
            disabled={!selectedSessionId}
            onClick={() => {
              void (async () => {
                try {
                  const picked = await window.agentDesktop.pickWorkspaceFiles();
                  if (picked.length === 0) {
                    return;
                  }
                  if (!selectedWorkspace) {
                    useSessionStore.setState({ error: "请先选择并确认工作区" });
                    return;
                  }
                  const relatives = picked.map((filePath) =>
                    toWorkspaceRelative(filePath, selectedWorkspace),
                  );
                  if (relatives.some((item) => item === null)) {
                    useSessionStore.setState({
                      error: "只能选择当前工作区内的文本文件",
                    });
                    return;
                  }
                  const insertion = relatives.filter(Boolean).join(" ");
                  setValue((current) =>
                    current.trim() ? `${current.trim()} ${insertion}` : insertion,
                  );
                  useSessionStore.setState({ error: null });
                } catch (err) {
                  useSessionStore.setState({
                    error: err instanceof Error ? err.message : String(err),
                  });
                }
              })();
            }}
          >
            <Paperclip aria-hidden />
          </Button>
          <div className="composer-toolbar-spacer" />
          {running ? (
            <Button
              type="button"
              data-composer-follow-up
              disabled={!canSend() || !runId}
              onClick={onFollowUp}
            >
              结束后发送
            </Button>
          ) : null}
          <Button
            type="button"
            variant="destructive"
            className={running ? undefined : "composer-stop-idle"}
            data-stop-run
            data-run-id={runId ?? ""}
            disabled={!running || !runId}
            onClick={() => void stopCurrentRun()}
          >
            停止
          </Button>
          <Button
            type="submit"
            data-composer-send
            disabled={!canSend() || (running && !runId)}
          >
            {running ? "插话" : "发送"}
          </Button>
        </div>
      </div>
    </form>
    </Glass>
  );
}
