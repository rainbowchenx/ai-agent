import { changeDraft, clearDraft, getDraft, restoreNext, useDraft } from "@/stores/drafts";
import type { ReactNode, SetStateAction } from "react";
import { ImagePlus, Paperclip, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Glass } from "open-glass-ui";
import { Button } from "@/components/ui/button";
import { QueueStrip } from "./queue-strip";
import {
  fileToAttachment,
  validateComposerImages,
  type ComposerImage,
} from "@/lib/composer-images";
import { canRunCompact, canShowCompact, compactHint, countUserTurns } from "@/lib/compact-context";
import { shouldSendOnEnter } from "@/lib/composer-enter";
import {
  fetchCommands,
  fetchPackageConfirms,
  fetchPrompts,
  fetchSkills,
  listSessionFiles,
  runPackageCommand,
} from "@/lib/api";
import {
  applyMention,
  composerHelpText,
  exactSlashCommand,
  filterCommands,
  findAtMention,
  findSlashQuery,
  mergeComposerCommands,
  parseExtensionCommand,
  type ComposerCommand,
} from "@/lib/composer-suggest";
import type {
  InstalledCommand,
  InstalledPrompt,
  InstalledSkill,
} from "@agent2026/shared";
import { canShowContinue } from "@/lib/continue-run";
import { findModelCapability, modelSupportsImages } from "@/lib/model-capability";
import { useSessionStore } from "@/stores/session-store";

import { toWorkspaceRelative } from "@/lib/workspace-attachment";

export function Composer({ controls }: { controls?: (compact: ReactNode) => ReactNode }) {
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
  const baseUrl = useSessionStore((s) => s.baseUrl);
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
  const selectedWorkspace = sessions.find((item) => item.id === selectedSessionId)?.workspaceRoot;
  const sessionRuns = useSessionStore((s) => s.sessionRuns);
  const stopCurrentRun = useSessionStore((s) => s.stopCurrentRun);
  const interrupt = useSessionStore((s) => s.interrupt);
  const modelCapabilities = useSessionStore((s) => s.modelCapabilities);
  const currentModel = useSessionStore((s) => s.config?.agents.default.model);
  const supportsImages = modelSupportsImages(findModelCapability(modelCapabilities, currentModel));
  const confirmInterruptContinue = useSessionStore((s) => s.confirmInterruptContinue);
  const { draft, recover } = useDraft(selectedSessionId);
  const { value, cursor, images } = draft;
  const setValue = (next: SetStateAction<string>) => changeDraft(selectedSessionId, "value", next);
  const setCursor = (next: SetStateAction<number>) =>
    changeDraft(selectedSessionId, "cursor", next);
  const setImages = (next: SetStateAction<ComposerImage[]>) =>
    changeDraft(selectedSessionId, "images", next);
  const [dismissed, setDismissed] = useState(false);
  const creating = useSessionStore((s) => s.creating);
  const createAndSelect = useSessionStore((s) => s.createAndSelect);
  const [files, setFiles] = useState<Array<{ path: string; kind: "file" }>>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [helpVisible, setHelpVisible] = useState(false);
  const [skills, setSkills] = useState<InstalledSkill[]>([]);
  const [prompts, setPrompts] = useState<InstalledPrompt[]>([]);
  const [extensionCommands, setExtensionCommands] = useState<InstalledCommand[]>([]);
  const [pendingImages, setPendingImages] = useState(0);
  const [filesLoading, setFilesLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const node = textareaRef.current;
    const pos = getDraft(selectedSessionId).cursor;
    node?.setSelectionRange(pos, pos);
    if (selectedSessionId && document.activeElement === document.body) node?.focus();
  }, [selectedSessionId]);
  const running = status === "running";
  const userTurnCount = countUserTurns(items);
  const canContinue =
    !compacting &&
    canShowContinue({
      selectedSessionId,
      status,
      latestRunStatus: sessionRuns[0]?.status,
    });
  const compactLocked = compactLockedTurns !== null && userTurnCount <= compactLockedTurns;
  const compactInput = {
    selectedSessionId,
    status,
    userTurnCount,
    compacting,
    compactLocked,
  };
  const canCompact = canShowCompact(compactInput);
  const compactReady = canRunCompact(compactInput);
  const compactDisabledHint = compactHint(compactInput);
  const mention = findAtMention(value, cursor);
  const slashQuery = mention ? null : findSlashQuery(value);
  const commands =
    slashQuery !== null
      ? filterCommands(
          slashQuery,
          mergeComposerCommands(skills, prompts, extensionCommands),
        )
      : [];
  const mentionOpen = Boolean(mention);
  const slashOpen = slashQuery !== null && commands.length > 0;
  const suggestOpen = !dismissed && (mentionOpen || slashOpen);
  const suggestCount = mentionOpen ? files.length : commands.length;
  useEffect(() => {
    if (activeIndex >= suggestCount) setActiveIndex(0);
  }, [activeIndex, suggestCount]);

  useEffect(() => {
    if (!baseUrl) {
      setSkills([]);
      setPrompts([]);
      setExtensionCommands([]);
      return;
    }
    let cancelled = false;
    void Promise.all([
      fetchSkills(baseUrl),
      fetchPrompts(baseUrl),
      fetchCommands(baseUrl),
    ])
      .then(([skillResult, promptResult, commandResult]) => {
        if (!cancelled) {
          setSkills(skillResult.skills);
          setPrompts(promptResult.prompts);
          setExtensionCommands(commandResult.commands);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSkills([]);
          setPrompts([]);
          setExtensionCommands([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [baseUrl, slashQuery !== null, helpVisible]);

  useEffect(() => {
    if (!mention || !selectedSessionId || !baseUrl) {
      setFiles([]);
      setFilesLoading(false);
      return;
    }
    let cancelled = false;
    setFiles([]);
    setFilesLoading(true);
    void listSessionFiles(baseUrl, selectedSessionId, mention.query)
      .then((listed) => {
        if (!cancelled) {
          setFiles(listed.files);
          setActiveIndex(0);
          setFilesLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFiles([]);
          setFilesLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [baseUrl, mention?.query, mention?.start, selectedSessionId, selectedWorkspace]);

  function payloadImages() {
    return images.map(({ mimeType, data }) => ({ mimeType, data }));
  }

  function canSend() {
    return !pendingImages && !creating && !compacting && (value.trim().length > 0 || images.length > 0);
  }

  function syncCursor(target: HTMLTextAreaElement) {
    const pos = target.selectionStart ?? target.value.length;
    if (getDraft(selectedSessionId).cursor !== pos) setCursor(pos);
  }

  function stillEditing() {
    const state = useSessionStore.getState();
    return textareaRef.current && state.selectedSessionId === selectedSessionId &&
      state.sessions.find((item) => item.id === selectedSessionId)?.workspaceRoot === selectedWorkspace;
  }

  async function onPickFiles(fileList: FileList | null) {
    if (!fileList) {
      return;
    }
    try {
      setPendingImages((n) => n + 1);
      const files = Array.from(fileList);
      const invalid = validateComposerImages([...images, ...files.map(({ type, size }) => ({ mimeType: type, size }))]);
      if (invalid) throw new Error(invalid);
      const added: ComposerImage[] = [];
      for (const file of files) {
        added.push(await fileToAttachment(file));
      }
      if (!stillEditing()) return;
      const next = [...getDraft(selectedSessionId).images, ...added];
      const error = validateComposerImages(next);
      if (error) {
        useSessionStore.setState({ error });
        return;
      }
      setImages(next);
      useSessionStore.setState({ error: null });
    } catch (err) {
      if (!stillEditing()) return;
      useSessionStore.setState({
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPendingImages((n) => n - 1);
    }
  }

  function clearComposer() {
    clearDraft(selectedSessionId);
    setFiles([]);
    setHelpVisible(false);
  }

  function insertMention(path: string) {
    if (!mention) {
      return;
    }
    const next = applyMention(value, mention.start, cursor, path);
    setValue(next);
    setCursor(mention.start + path.length + 1);
    setFiles([]);
    queueMicrotask(() => {
      const node = textareaRef.current;
      if (!node) {
        return;
      }
      const pos = mention.start + path.length + 1;
      node.focus();
      node.setSelectionRange(pos, pos);
    });
  }

  async function runSlashCommand(id: "compact" | "help") {
    if (id === "help") {
      setHelpVisible(true);
      setValue("");
      setCursor(0);
      return;
    }
    if (!compactReady) {
      useSessionStore.setState({
        error: compactDisabledHint ?? "当前还不能压缩上下文",
      });
      return;
    }
    const ok = await compactCurrentSession();
    if (
      ok &&
      getDraft(selectedSessionId).value === value &&
      getDraft(selectedSessionId).images === images
    ) {
      clearComposer();
    }
  }

  function chooseActiveSuggestion() {
    if (mentionOpen) {
      const file = files[activeIndex];
      if (file) {
        insertMention(file.path);
      }
      return;
    }
    const command = commands[activeIndex];
    if (command) {
      chooseCommand(command);
    }
  }

  function chooseCommand(command: ComposerCommand) {
    if (command.kind === "insert") {
      setValue(`${command.label} `);
      setCursor(command.label.length + 1);
      setHelpVisible(false);
      queueMicrotask(() => {
        const node = textareaRef.current;
        if (!node) {
          return;
        }
        node.focus();
        node.setSelectionRange(command.label.length + 1, command.label.length + 1);
      });
      return;
    }
    if (command.id === "compact" || command.id === "help") {
      void runSlashCommand(command.id);
    }
  }

  async function runExtensionCommand(name: string, args: string) {
    if (!baseUrl) {
      return;
    }
    let sessionId = selectedSessionId;
    if (!sessionId) {
      const created = await createAndSelect();
      sessionId = useSessionStore.getState().selectedSessionId;
      if (!created || !sessionId) {
        return;
      }
    }
    try {
      let finished = false;
      const commandPromise = runPackageCommand(baseUrl, {
        name,
        args,
        sessionId,
      }).finally(() => {
        finished = true;
      });
      while (!finished) {
        try {
          const pending = await fetchPackageConfirms(baseUrl, sessionId);
          for (const confirm of pending.confirms) {
            useSessionStore.getState().showPackageConfirm(confirm);
          }
        } catch {
          // Keep waiting for the command result even if a poll fails.
        }
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }
      await commandPromise;
      await useSessionStore.getState().selectSession(sessionId);
      setValue("");
      setCursor(0);
    } catch (error) {
      useSessionStore.setState({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const slash = exactSlashCommand(value);
    if (slash) {
      void runSlashCommand(slash);
      return;
    }
    const extensionCommand = parseExtensionCommand(value, extensionCommands);
    if (extensionCommand) {
      void runExtensionCommand(extensionCommand.name, extensionCommand.args);
      return;
    }
    if (suggestOpen && suggestCount > 0) {
      chooseActiveSuggestion();
      return;
    }
    if (!canSend()) {
      return;
    }
    if (running && !runId) {
      return;
    }
    if (!selectedSessionId) {
      void createAndSelect().then((created) => {
        const state = useSessionStore.getState();
        const id = state.selectedSessionId;
        if (!created || !id) return;
        const current = getDraft(id);
        if (current.value !== value || current.images !== images) return;
        if (state.sessions.find((session) => session.id === id)?.workspaceBound === false) return;
        if (sendMessage(value, payloadImages())) clearDraft(id);
      });
      return;
    }
    if (
      !running &&
      sessions.find((item) => item.id === selectedSessionId)?.workspaceBound === false
    ) {
      useSessionStore.setState({ error: "请先绑定工作区，输入内容已保留。" });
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
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (suggestOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((current) => (suggestCount === 0 ? 0 : (current + 1) % suggestCount));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((current) =>
          suggestCount === 0 ? 0 : (current - 1 + suggestCount) % suggestCount,
        );
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setFiles([]);
        event.stopPropagation();
        setDismissed(true);
        return;
      }
      if (shouldSendOnEnter(event) && suggestCount > 0) {
        event.preventDefault();
        chooseActiveSuggestion();
        return;
      }
    }
    if (!shouldSendOnEnter(event)) {
      return;
    }
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  const compactAction =
    canCompact && !interrupt ? (
      <>
        <Button
          type="button"
          variant="secondary"
          data-compact-context
          disabled={!compactReady}
          onClick={() => {
            void compactCurrentSession();
          }}
        >
          压缩上下文
        </Button>
        {compactDisabledHint ? (
          <span data-compact-hint className="text-xs text-muted-foreground">
            {compactDisabledHint}
          </span>
        ) : null}
      </>
    ) : null;

  const form = (
    <form data-composer onSubmit={onSubmit} className="composer-form">
      {recover.length > 0 && (
        <button
          type="button"
          className="draft-recover"
          onClick={() => restoreNext(selectedSessionId)}
        >
          找回未确认的消息（{recover.length}）
        </button>
      )}
      {interrupt ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm" data-interrupt-banner>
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
      {!interrupt && (canContinue || (canCompact && !controls)) ? (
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
          {!controls && compactAction}
        </div>
      ) : null}
      {helpVisible ? (
        <div data-composer-help className="text-xs text-muted-foreground">
          {composerHelpText(skills, extensionCommands)}
        </div>
      ) : null}
      {pendingImages > 0 && <span className="text-xs" role="status">正在读取图片…</span>}
      {images.length > 0 ? (
        <div className="composer-previews">
          {images.map((image, index) => (
            <button
              key={`${image.name}-${index}`}
              type="button"
              aria-label={"移除图片 " + image.name}
              title={"移除 " + image.name}
              className="composer-preview"
              onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
            >
              <img alt={image.name} src={`data:${image.mimeType};base64,${image.data}`} />
              <span>{image.name}</span>
              <X size={14} aria-hidden />
            </button>
          ))}
        </div>
      ) : null}
      <div className="composer-shell">
        {suggestOpen ? (
          <div data-composer-suggest className="composer-suggest" role="listbox">
            {mentionOpen
              ? files.map((file, index) => (
                  <button
                    key={file.path}
                    type="button"
                    role="option"
                    data-composer-suggest-item={file.path}
                    className={
                      index === activeIndex
                        ? "composer-suggest-item is-active"
                        : "composer-suggest-item"
                    }
                    onMouseDown={(event) => {
                      event.preventDefault();
                      insertMention(file.path);
                    }}
                  >
                    {file.path}
                  </button>
                ))
              : commands.map((command, index) => (
                  <button
                    key={command.id}
                    type="button"
                    role="option"
                    data-composer-suggest-item={command.label}
                    className={
                      index === activeIndex
                        ? "composer-suggest-item is-active"
                        : "composer-suggest-item"
                    }
                    onMouseDown={(event) => {
                      event.preventDefault();
                      chooseCommand(command);
                    }}
                  >
                    <span>{command.label}</span>
                    <span className="composer-suggest-hint">{command.hint}</span>
                  </button>
                ))}
            {mentionOpen && files.length === 0 ? (
              <div className="composer-suggest-empty">
                {filesLoading ? "正在查找工作区文件…" : "没有匹配的工作区文件"}
              </div>
            ) : null}
          </div>
        ) : null}
        <QueueStrip />
        <textarea
          ref={textareaRef}
          data-composer-input
          aria-label="消息"
          onPaste={(event) => {
            if (Array.from(event.clipboardData.files).some((file) => file.type.startsWith("image/"))) {
              if (!supportsImages) {
                useSessionStore.setState({ error: "当前模型不支持图片，请切换模型后再粘贴。" });
                return;
              }
              event.preventDefault();
              void onPickFiles(event.clipboardData.files);
            }
          }}
          className="composer-input"
          rows={2}
          value={value}
          onChange={(e) => {
            setDismissed(false);
            setValue(e.target.value);
            syncCursor(e.target);
            setHelpVisible(false);
          }}
          onSelect={(e) => syncCursor(e.currentTarget)}
          onClick={(e) => syncCursor(e.currentTarget)}
          onKeyUp={(e) => syncCursor(e.currentTarget)}
          onKeyDown={onKeyDown}
          disabled={creating}
          placeholder={
            selectedSessionId ? "继续提问，@ 引用文件，/ 使用命令" : "想做什么？发送时创建会话"
          }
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
            title="添加图片（也可粘贴）"
            aria-label="附图"
            disabled={!selectedSessionId || !supportsImages}
            onClick={() => fileRef.current?.click()}
          >
            <ImagePlus aria-hidden />
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            data-composer-pick-files
            title="引用工作区文本文件"
            aria-label="选文件"
            disabled={!selectedSessionId}
            onClick={() => {
              void (async () => {
                try {
                  const picked = await window.agentDesktop.pickWorkspaceFiles();
                  if (!stillEditing() || picked.length === 0) {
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
                  if (!stillEditing()) return;
                  useSessionStore.setState({
                    error: err instanceof Error ? err.message : String(err),
                  });
                }
              })();
            }}
          >
            <Paperclip aria-hidden />
          </Button>
          {controls?.(compactAction)}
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
          <Button type="submit" title="Enter 发送，Shift + Enter 换行" data-composer-send disabled={!canSend() || (running && !runId)}>
            {running ? "插话" : "发送"}
          </Button>
        </div>
      </div>
    </form>
  );
  return controls ? (
    <div className="composer-dock">{form}</div>
  ) : (
    <Glass as="div" className="composer-dock" material="regular">
      {form}
    </Glass>
  );
}
