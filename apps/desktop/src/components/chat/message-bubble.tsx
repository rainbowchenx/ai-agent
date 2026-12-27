import type { ChatItem } from "@/lib/apply-run-event";
import { stripDiffReportFence, type MessageUsage } from "@agent2026/shared";
import { cn } from "@/lib/utils";
import { PermissionCard } from "./permission-card";
import { UsageMeter } from "./usage-meter";

function formatUsage(usage: MessageUsage): string {
  const cost =
    usage.costTotal !== undefined ? ` · ${usage.costTotal}` : "";
  return `输入 ${usage.input} · 输出 ${usage.output} · 合计 ${usage.totalTokens}${cost}`;
}

export function MessageBubble({
  item,
  onRespondPermission,
}: {
  item: Extract<
    ChatItem,
    { kind: "user" | "assistant" | "error" | "permission" | "compact" }
  >;
  onRespondPermission?: (
    requestId: string,
    allow: boolean,
    scope?: "once" | "session",
  ) => void;
}) {
  if (item.kind === "compact") {
    return (
      <div
        data-context-compacted
        data-message
        data-message-kind="compact"
        data-message-id={item.id}
        className="rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
      >
        {item.message}
      </div>
    );
  }

  if (item.kind === "error") {
    return (
      <div
        data-message
        data-message-kind="error"
        data-message-id={item.id}
        className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive-foreground"
      >
        {item.message}
      </div>
    );
  }

  if (item.kind === "permission") {
    return (
      <PermissionCard
        item={item}
        onRespond={onRespondPermission ?? (() => undefined)}
      />
    );
  }

  const isUser = item.kind === "user";
  return (
    <div
      data-message
      data-message-kind={item.kind}
      data-message-id={item.id}
      className={cn("flex", isUser ? "justify-end" : "justify-start")}
    >
      <div
        className={cn(
          "flex max-w-[85%] flex-col rounded-md px-3 py-2 text-sm whitespace-pre-wrap break-words",
          isUser
            ? "bg-primary text-primary-foreground"
            : "bg-secondary text-secondary-foreground",
        )}
      >
        {item.kind === "assistant" && item.thinking ? (
          <details data-thinking-block className="thinking-block">
            <summary>思考</summary>
            <div>{item.thinking}</div>
          </details>
        ) : null}
        {item.kind === "user" && item.images
          ? item.images.map((image, index) => (
              <img
                key={`${item.id}-${index}`}
                data-message-image
                className="message-image"
                alt=""
                src={`data:${image.mimeType};base64,${image.data}`}
              />
            ))
          : null}
        {item.kind === "assistant" && item.streaming && !item.content
          ? "…"
          : item.kind === "assistant"
            ? stripDiffReportFence(item.content)
            : item.content}
        {item.kind === "assistant" && item.streaming && item.content ? (
          <span className="ml-0.5 inline-block animate-pulse">▍</span>
        ) : null}
        {item.kind === "assistant" && item.usage ? (
          <div data-message-usage className="message-usage">
            {formatUsage(item.usage)}
            <UsageMeter usage={item.usage} compact />
          </div>
        ) : null}
      </div>
    </div>
  );
}
