import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { GitBranch } from "lucide-react";
import { SidebarToggle } from "../layout/work-shell";
import { FirstUsePanel } from "./first-use-panel";
import type { ChatItem } from "@/lib/apply-run-event";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useSessionStore } from "@/stores/session-store";
import { runStatusLabel } from "@/lib/run-status";
import { UsageMeter } from "./usage-meter";
import { shouldShowRunActivity } from "@/lib/run-activity";
import { Composer } from "./composer";
import { MessageBubble } from "./message-bubble";
import { RunActivity } from "./run-activity";
import { ReportCard } from "./report-card";
import { ResultPane } from "./result-pane";
import { ToolCard } from "./tool-card";

function groupSteps(items: ChatItem[]) {
  const groups: ChatItem[][] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (
      item.kind === "tool" &&
      !item.isError &&
      item.result != null &&
      item.status === "done" &&
      last?.[0]?.kind === "tool" &&
      !last[0].isError &&
      last[0].result != null &&
      last[0].status === "done"
    ) {
      last.push(item);
    } else groups.push([item]);
  }
  return groups;
}

const positions = new Map<string, number>();
export function ChatPane({
  controls,
  blocked,
}: {
  controls?: (compact: ReactNode) => ReactNode;
  blocked?: boolean;
}) {
  const items = useSessionStore((s) => s.run.items);
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
  const sessions = useSessionStore((s) => s.sessions);
  const selectedTitle =
    sessions.find((session) => session.id === selectedSessionId)?.title ||
    (selectedSessionId ? "未命名会话" : "未选择会话");
  const status = useSessionStore((s) => s.run.status);
  const taskOutcome = useSessionStore((s) => s.run.taskOutcome);
  const runUsage = useSessionStore((s) => s.run.runUsage);
  const startedAt = useSessionStore((s) => s.run.startedAt);
  const toolCalls = items.filter((item) => item.kind === "tool").length;
  const elapsedMs = startedAt ? Date.now() - startedAt : 0;
  const tracePanelOpen = useSessionStore((s) => s.tracePanelOpen);
  const setTracePanelOpen = useSessionStore((s) => s.setTracePanelOpen);
  const respondPermission = useSessionStore((s) => s.respondPermission);
  const answerAskUser = useSessionStore((s) => s.answerAskUser);
  const report = useSessionStore((s) => s.report);
  const openEvidencePreview = useSessionStore((s) => s.openEvidencePreview);
  const mainView = useSessionStore((s) => s.mainView);
  const setMainView = useSessionStore((s) => s.setMainView);
  const interjectionStatus = useSessionStore((s) => s.interjectionStatus);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [paused, setPaused] = useState(false);
  const [find, setFind] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const anchor = selectedSessionId + ":" + mainView;
  const lastPosition = useRef(0);
  const pending = items.some(
    (item) => (item.kind === "permission" || item.kind === "ask_user") && item.status === "pending",
  );
  const gotoEnd = () => {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
    follow.current = true;
    setPaused(false);
  };
  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const old = positions.get(anchor);
    follow.current = old === undefined && mainView === "chat" && items.length > 0;
    setPaused(old !== undefined && mainView === "chat" && items.length > 0);
    node.scrollTop = old ?? (follow.current ? node.scrollHeight : 0);
    lastPosition.current = node.scrollTop;
    if (items.length === 0 && mainView === "chat") follow.current = true;
    setFind(false);
    setQuery("");
    return () => {
      if (follow.current) positions.delete(anchor);
      else {
        if (positions.size >= 100) positions.delete(positions.keys().next().value!);
        positions.set(anchor, lastPosition.current);
      }
    };
  }, [anchor, mainView]);
  useLayoutEffect(() => {
    if (items.length > 0 && follow.current && !window.getSelection()?.toString()) gotoEnd();
  }, [items, status, mainView, report]);
  useEffect(() => {
    const open = () => {
      setFind(true);
      setIndex(0);
    };
    window.addEventListener("desk-find", open);
    return () => window.removeEventListener("desk-find", open);
  }, []);
  const hits =
    find && query
      ? Array.from(
          scroller.current?.querySelectorAll<HTMLElement>(
            "[data-message], [data-diff-report] article, [data-report-markdown]",
          ) ?? [],
        ).filter((node) => node.innerText.toLowerCase().includes(query.toLowerCase()))
      : [];
  const hit = hits.length ? hits[index % hits.length] : null;
  useEffect(() => {
    if (!hit) return;
    hit.dataset.match = "";
    hit.scrollIntoView({ block: "center" });
    return () => {
      delete hit.dataset.match;
    };
  }, [hit]);
  const renderItem = (item: ChatItem) =>
    item.kind === "tool" ? (
      <ToolCard key={item.id} item={item} />
    ) : (
      <div
        key={item.id}
        data-pending-action={
          (item.kind === "permission" || item.kind === "ask_user") && item.status === "pending"
            ? ""
            : undefined
        }
      >
        <MessageBubble
          item={item}
          onRespondPermission={respondPermission}
          onAnswerAskUser={answerAskUser}
        />
      </div>
    );

  return (
    <section
      className="panel"
      inert={blocked}
      data-chat-pane=""
      data-active-session={selectedSessionId ?? undefined}
      data-workbench-view={mainView}
    >
      <div className="panel-header session-header">
        {controls && <SidebarToggle />}
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="panel-title session-title">
            {controls
              ? selectedSessionId
                ? selectedTitle
                : "新对话"
              : mainView === "result"
                ? "结果"
                : "对话"}
          </h2>
          <span className="session-header-meta font-mono">
            {!controls && selectedTitle}{" "}
            {pending
              ? "待处理"
              : status === "completed" && taskOutcome && taskOutcome !== "achieved"
                ? "运行结束"
                : runStatusLabel(status)}
            <span className="sr-only"> · {status}</span>
            {taskOutcome && taskOutcome !== "achieved" && status !== "running"
              ? " · " +
                { partial: "部分完成", needs_input: "待补充", unverifiable: "未验证" }[taskOutcome]
              : ""}
          </span>
          <span className="session-header-meta font-mono" data-run-budget>
            调用 {toolCalls}
            {runUsage ? ` · 用量 ${runUsage.totalTokens}` : ""}
            {startedAt && status === "running"
              ? ` · ${Math.max(1, Math.round(elapsedMs / 1000))}s`
              : ""}
          </span>
          {runUsage ? <UsageMeter usage={runUsage} compact /> : null}
          {interjectionStatus ? (
            <span data-interjection-status className="text-xs text-muted-foreground">
              {interjectionStatus}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {(!controls || report) && (
            <SegmentedControl
              value={mainView}
              ariaLabel="对话视图"
              onValueChange={setMainView}
              options={[
                {
                  value: "chat",
                  label: "对话",
                  buttonProps: { "data-view-chat": "" },
                },
                {
                  value: "result",
                  label: "结果",
                  buttonProps: { "data-view-result": "" },
                },
              ]}
            />
          )}
          <button
            type="button"
            className={`trace-toggle${tracePanelOpen ? " active" : ""}`}
            data-trace-toggle
            aria-pressed={tracePanelOpen}
            onClick={() => setTracePanelOpen(!tracePanelOpen)}
          >
            <GitBranch width={16} height={16} aria-hidden />
            {controls ? "过程" : "调用轨迹"}
          </button>
        </div>
      </div>
      {find && (
        <form
          className="thread-find"
          onSubmit={(e) => {
            e.preventDefault();
            setIndex(index + 1);
          }}
        >
          <input
            autoFocus
            aria-label="查找对话"
            placeholder="在当前对话中查找"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setFind(false);
            }}
          />
          <span>
            {hits.length ? (index % hits.length) + 1 : 0} / {hits.length}
          </span>
          <button>下一处</button>
          <button type="button" onClick={() => setFind(false)}>
            关闭
          </button>
        </form>
      )}
      <div
        className="thread-scroll"
        ref={scroller}
        onScroll={(event) => {
          const node = event.currentTarget;
          lastPosition.current = node.scrollTop;
          if (mainView !== "chat") return;
          follow.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 64;
          setPaused(!follow.current);
        }}
      >
        {controls && <FirstUsePanel />}
        {mainView === "result" ? (
          <ResultPane />
        ) : (
          <div data-chat-list className="space-y-2 p-3">
            {items.length === 0 ? (
              <div className="thread-empty">
                <h2>{selectedSessionId ? "从哪里开始？" : "今天想完成什么？"}</h2>
            <p>输入问题，或用 @ 引用工作区文件、用 / 选择命令。</p>
              </div>
            ) : (
              groupSteps(items).map((group) =>
                group.length === 1 ? (
                  renderItem(group[0])
                ) : (
                  <details key={group[0].id} className="step-group">
                    <summary>已完成 {group.length} 次工具调用</summary>
                    {group.map(renderItem)}
                  </details>
                ),
              )
            )}
            {report && controls ? (
              <button type="button" className="report-link" onClick={() => setMainView("result")}>
                查看比对报告 · {report.diffs.length} 项变化，{report.pending.length} 项待确认 →
              </button>
            ) : report ? (
              <ReportCard
                report={report}
                onOpen={(sourceId) => {
                  void openEvidencePreview(sourceId);
                }}
              />
            ) : null}
            {!pending && shouldShowRunActivity(status, items) ? <RunActivity /> : null}
          </div>
        )}
      </div>
      {(paused || (pending && mainView !== "chat")) && (
        <button
          className="jump-end"
          onClick={() => {
            setMainView("chat");
            requestAnimationFrame(() => {
              if (pending)
                scroller.current
                  ?.querySelector("[data-pending-action]")
                  ?.scrollIntoView({ block: "center" });
              else gotoEnd();
            });
          }}
        >
          {pending ? "查看待处理请求" : "回到最新 ↓"}
        </button>
      )}
      <Composer key={selectedSessionId} controls={controls} />
    </section>
  );
}
