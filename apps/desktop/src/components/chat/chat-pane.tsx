import { useEffect, useRef } from "react";
import { GitBranch } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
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

export function ChatPane() {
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
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [items, status, mainView]);

  return (
    <section
      className="panel"
      data-chat-pane=""
      data-active-session={selectedSessionId ?? undefined}
      data-workbench-view={mainView}
    >
      <div className="panel-header session-header">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="panel-title session-title">
            {mainView === "result" ? "结果" : "对话"}
          </h2>
          <span className="session-header-meta font-mono">
            {selectedTitle} · {runStatusLabel(status)}
            <span className="sr-only"> · {status}</span>
            {taskOutcome && taskOutcome !== "achieved" ? ` · ${taskOutcome}` : ""}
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
          <button
            type="button"
            className={`trace-toggle${tracePanelOpen ? " active" : ""}`}
            data-trace-toggle
            aria-pressed={tracePanelOpen}
            onClick={() => setTracePanelOpen(!tracePanelOpen)}
          >
            <GitBranch width={16} height={16} aria-hidden />
            调用轨迹
          </button>
        </div>
      </div>
      <ScrollArea className="flex-1">
        {mainView === "result" ? (
          <ResultPane />
        ) : (
          <div data-chat-list className="space-y-2 p-3">
            {items.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {selectedSessionId
                  ? "发送一条消息开始对话。"
                  : "先新建或选择会话。"}
              </p>
            ) : (
              items.map((item) =>
                item.kind === "tool" ? (
                  <ToolCard key={item.id} item={item} />
                ) : (
                  <MessageBubble
                    key={item.id}
                    item={item}
                    onRespondPermission={respondPermission}
                    onAnswerAskUser={answerAskUser}
                  />
                ),
              )
            )}
            {report ? (
              <ReportCard
                report={report}
                onOpen={(sourceId) => {
                  void openEvidencePreview(sourceId);
                }}
              />
            ) : null}
            {shouldShowRunActivity(status, items) ? <RunActivity /> : null}
            <div ref={bottomRef} />
          </div>
        )}
      </ScrollArea>
      <Composer />
    </section>
  );
}
