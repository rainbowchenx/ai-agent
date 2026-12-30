import { useMemo } from "react";
import type { ChatItem } from "@/lib/apply-run-event";
import { renderAssistantMarkdown } from "@/lib/assistant-markdown";
import type { MessageUsage } from "@agent2026/shared";
import { cn } from "@/lib/utils";
import { AskUserCard } from "./ask-user-card";
import { PermissionCard } from "./permission-card";
import { UsageMeter } from "./usage-meter";
import { useUiStore } from "@/stores/ui-store";

function formatUsage(usage: MessageUsage): string {
  const cost =
    usage.costTotal ? ` · ${usage.costTotal}` : "";
  const cache = usage.cacheRead + usage.cacheWrite;
  return `输入 ${usage.input} · 输出 ${usage.output}${cache ? " · 缓存 " + cache : ""} · 合计 ${usage.totalTokens}${cost}`;
}

export function MessageBubble({
  item,
  onRespondPermission,
  onAnswerAskUser,
}: {
  item: Extract<
    ChatItem,
    {
      kind:
        | "user"
        | "assistant"
        | "error"
        | "permission"
        | "compact"
        | "ask_user";
    }
  >;
  onRespondPermission?: (
    requestId: string,
    allow: boolean,
    scope?: "once" | "session",
  ) => void;
  onAnswerAskUser?: (requestId: string, answer: string) => void;
}) {
  const markdown = useMemo(() =>
    item.kind === "assistant" ? renderAssistantMarkdown(item.content) : "", [item]);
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
    const modelMismatch = /model_not_found|supported (?:api )?model names|model .{0,100}(?:does not exist|is not supported)|unknown model|invalid model (?:name|id)/i.test(item.message);
    return (
      <div
        data-message
        data-message-kind="error"
        data-message-id={item.id}
        className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive-foreground"
      >
        {modelMismatch ? (
          <>
            <p>当前服务不支持此模型。请核对服务地址和模型名称，然后重新发送。</p>
            <button className="underline" onClick={() => {
              const ui = useUiStore.getState();
              ui.setSettingsSection("section-models");
              ui.setView("settings");
            }}>打开模型设置</button>
            <details><summary>查看原始错误</summary>{item.message}</details>
          </>
        ) : item.message}
        {item.nextStep && <p>{item.nextStep}</p>}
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

  if (item.kind === "ask_user") {
    return (
      <AskUserCard
        item={item}
        onAnswer={onAnswerAskUser ?? (() => undefined)}
      />
    );
  }

  const isUser = item.kind === "user";
  if (item.kind === "assistant" && !item.content && !item.thinking && !item.streaming) return null;
  return (
    <div
      data-message
      data-message-kind={item.kind}
      data-message-id={item.id}
      className={cn("flex", isUser ? "justify-end" : "justify-start")}
    >
      <div
        className={cn(
          "flex max-w-[85%] flex-col rounded-md px-3 py-2 text-sm break-words",
          isUser
            ? "whitespace-pre-wrap bg-primary text-primary-foreground"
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
        {item.kind === "assistant" && item.streaming && !item.content ? (
          "…"
        ) : item.kind === "assistant" ? (
          <div
            onClick={async (event) => {
              const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-copy-code]");
              const code = button?.closest(".code-sample")?.querySelector("code");
              if (!button || !code || button.disabled) return;
              button.disabled = true;
              try {
                await navigator.clipboard.writeText(code.textContent ?? "");
                button.textContent = "已复制";
              } catch {
                button.textContent = "复制失败，请手动选择";
              } finally {
                setTimeout(() => {
                  button.textContent = "复制代码";
                  button.disabled = false;
                }, 1800);
              }
            }}
            data-message-markdown
            className="message-markdown"
            dangerouslySetInnerHTML={{
              __html: markdown,
            }}
          />
        ) : (
          item.content
        )}
        {item.kind === "assistant" && item.streaming && item.content ? (
          <span className="ml-0.5 inline-block animate-pulse">▍</span>
        ) : null}
        {item.kind === "assistant" && item.usage && item.usage.totalTokens > 0 ? (
          <div data-message-usage className="message-usage">
            {formatUsage(item.usage)}
            <UsageMeter usage={item.usage} compact />
          </div>
        ) : null}
      </div>
    </div>
  );
}
