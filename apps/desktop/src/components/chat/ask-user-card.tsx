import { useState } from "react";
import { MessageCircleQuestion } from "lucide-react";
import type { ChatItem } from "@/lib/apply-run-event";

type AskUserItem = Extract<ChatItem, { kind: "ask_user" }>;

const STATUS_LABEL: Record<Exclude<AskUserItem["status"], "pending">, string> = {
  answered: "已回答",
  expired: "已失效",
};

export function AskUserCard({
  item,
  onAnswer,
}: {
  item: AskUserItem;
  onAnswer: (requestId: string, answer: string) => void;
}) {
  const pending = item.status === "pending";
  const confirmMode =
    item.options?.includes("是") === true && item.options?.includes("否") === true;
  const [draft, setDraft] = useState("");

  function submit(answer: string) {
    const next = answer.trim();
    if (!pending || !next) {
      return;
    }
    onAnswer(item.requestId, next);
  }

  return (
    <div
      data-message
      data-message-kind="ask_user"
      data-message-id={item.id}
      data-request-id={item.requestId}
      data-ask-user-status={item.status}
      className="ask-user-card-row"
    >
      <div className="ask-user-card">
        <div className="ask-user-card-header">
          <MessageCircleQuestion size={16} aria-hidden />
          <div>
            <div className="ask-user-card-title">需要你的回答</div>
            <div className="ask-user-card-question" data-ask-user-question>
              {item.question}
            </div>
          </div>
        </div>
        {item.options && item.options.length > 0 ? (
          <div className="ask-user-card-options">
            {item.options.map((option) => (
              <button
                key={option}
                type="button"
                className="ask-user-card-btn"
                data-ask-user-option={option}
                disabled={!pending}
                onClick={() => submit(option)}
              >
                {option}
              </button>
            ))}
          </div>
        ) : null}
        {pending && !confirmMode ? (
          <form
            className="ask-user-card-form"
            onSubmit={(event) => {
              event.preventDefault();
              submit(draft);
            }}
          >
            <input
              data-ask-user-input
              className="ask-user-card-input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="输入回答后发送"
            />
            <button
              type="submit"
              className="ask-user-card-btn"
              data-ask-user-submit
              disabled={!draft.trim()}
            >
              回答
            </button>
          </form>
        ) : pending ? null : (
          <div className="ask-user-card-result" data-ask-user-result>
            {item.status === "answered" && item.answer
              ? `${STATUS_LABEL.answered}：${item.answer}`
              : item.status === "expired"
                ? STATUS_LABEL.expired
                : STATUS_LABEL.answered}
          </div>
        )}
      </div>
    </div>
  );
}
