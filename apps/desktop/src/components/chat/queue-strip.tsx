import { Button } from "@/components/ui/button";
import { isPendingQueueId } from "@/lib/apply-run-event";
import { useSessionStore } from "@/stores/session-store";

function kindLabel(kind: "steer" | "follow_up"): string {
  return kind === "steer" ? "下轮生效" : "本轮结束后发送";
}

export function QueueStrip() {
  const status = useSessionStore((s) => s.run.status);
  const queue = useSessionStore((s) => s.run.queue);
  const withdrawQueued = useSessionStore((s) => s.withdrawQueued);

  if (status !== "running" || queue.length === 0) {
    return null;
  }

  return (
    <div className="queue-strip" data-queue-strip>
      {queue.map((item) => (
        <div
          key={item.id}
          className="queue-item"
          data-queue-item
          data-queue-kind={item.kind}
          data-queue-id={item.id}
        >
          <div className="queue-item-body">
            <div className="queue-item-kind">{isPendingQueueId(item.id) ? "等待接收" : "已接收 · " + kindLabel(item.kind)}</div>
            {item.images?.map((image, index) => (
              <img
                key={`${item.id}-${index}`}
                data-message-image
                className="message-image"
                alt=""
                src={`data:${image.mimeType};base64,${image.data}`}
              />
            ))}
            {item.content ? <div>{item.content}</div> : null}
          </div>
          <Button
            type="button"
            variant="secondary"
            data-queue-withdraw
            disabled={isPendingQueueId(item.id)}
            onClick={() => {
              withdrawQueued(item.id);
            }}
          >
            撤回
          </Button>
        </div>
      ))}
    </div>
  );
}
