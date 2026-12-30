import { ChevronRight, CircleAlert, FileText, LoaderCircle, Terminal } from "lucide-react";
import { useState } from "react";
import type { ChatItem } from "@/lib/apply-run-event";
import { formatToolDuration } from "@/lib/tool-duration";
import { cn } from "@/lib/utils";

export function ToolCard({
  item,
}: {
  item: Extract<ChatItem, { kind: "tool" }>;
}) {
  const [expanded, setExpanded] = useState<boolean>();
  const open = expanded ?? item.status === "running";
  const status = item.status === "running" ? "执行中" : item.isError ? "未成功"
    : item.result == null ? "未收到结果" : "已完成";

  const path = item.arguments && typeof item.arguments === "object" && "path" in item.arguments
    && typeof item.arguments.path === "string" ? item.arguments.path : "";
  const Icon = item.status === "running" ? LoaderCircle : item.isError ? CircleAlert : path ? FileText : Terminal;

  return (
    <div
      data-tool-card
      data-tool-call-id={item.toolCallId}
      data-tool-name={item.name}
      data-tool-status={item.status}
      className={cn(
        "rounded-md border bg-card text-sm",
        item.isError && "border-destructive/50",
      )}
    >
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
        onClick={() => setExpanded(!open)}
        aria-expanded={open}
      >
        <Icon size={15} aria-hidden className={item.status === "running" ? "motion-safe:animate-spin" : ""} />
        <span className="tool-summary">
          <span className="font-mono text-xs">{item.name}</span>
          {path && <span className="tool-path" title={path}>{path}</span>}
          <span className="ml-2 text-muted-foreground">{status}</span>
          {item.status === "done" && typeof item.durationMs === "number" ? (
            <span className="ml-2 text-muted-foreground" data-tool-duration>
              {formatToolDuration(item.durationMs)}
            </span>
          ) : null}
        </span>
        <span className="sr-only">{open ? "收起" : "展开"}</span>
        <ChevronRight size={14} aria-hidden className={open ? "rotate-90" : ""} />
      </button>
      {open ? (
        <div className="space-y-2 border-t px-3 py-2">
          <div>
            <div className="text-xs text-muted-foreground">调用参数</div>
            <pre className="overflow-x-auto text-xs">
              {JSON.stringify(item.arguments ?? {}, null, 2)}
            </pre>
          </div>
          {item.result != null ? (
            <div>
              <div className="text-xs text-muted-foreground">
                {item.isError ? "错误信息" : "返回结果"}
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap text-xs">
                {item.result}
              </pre>
            </div>
          ) : item.progress ? (
            <div data-tool-progress>
              <div className="text-xs text-muted-foreground">当前进度</div>
              <pre className="overflow-x-auto whitespace-pre-wrap text-xs">
                {item.progress}
              </pre>
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">{status}</div>
          )}
        </div>
      ) : null}
    </div>
  );
}
