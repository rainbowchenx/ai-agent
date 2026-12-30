import type { TraceNode } from "@/lib/trace-nodes";

function nodeClassName(node: TraceNode): string {
  const base = "trace-node";
  switch (node.kind) {
    case "run_start":
    case "run_end":
      return `${base} run-node`;
    case "generation":
      return `${base} model-node`;
    case "tool":
      return `${base} tool-node`;
    case "error":
      return `${base} error-node`;
    default:
      return base;
  }
}

function nodeTitle(node: TraceNode): string {
  switch (node.kind) {
    case "run_start":
      return "开始运行";
    case "run_end":
      return { stopped: "已停止", completed: "运行结束", error: "运行出错" }[node.reason];
    case "generation":
      return node.name && node.name !== "generation" ? `模型 · ${node.name}` : "模型生成";
    case "tool":
      return node.name;
    case "error":
      return "错误";
    default:
      return "node";
  }
}

function nodeTime(node: TraceNode): string | undefined {
  if (node.kind !== "run_start" || !node.at) {
    return undefined;
  }
  const date = new Date(node.at);
  if (Number.isNaN(date.getTime())) {
    return node.at;
  }
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function nodeSummary(node: TraceNode): string | undefined {
  switch (node.kind) {
    case "generation":
      return node.status === "running" ? "生成中…" : node.status === "ok" ? "已完成" : "生成失败";
    case "tool":
      if (node.summary) {
        return node.summary;
      }
      return node.status === "running" ? "执行中…" : node.status === "ok" ? "已完成" : "未成功";
    case "error":
      return node.message;
    default:
      return undefined;
  }
}

type TraceTimelineProps = {
  nodes: TraceNode[];
  isLive?: boolean;
};

export function TraceTimeline({ nodes, isLive = false }: TraceTimelineProps) {
  return (
    <div className="trace-timeline" data-trace-timeline>
      {isLive ? (
        <div className="trace-live-indicator" data-trace-live>
          <span className="live-dot" aria-hidden />
          <span>进行中</span>
        </div>
      ) : null}
      <div className="trace-timeline-list">
        {nodes.map((node) => {
          const summary = nodeSummary(node);
          const time = nodeTime(node);
          return (
            <div
              key={node.id}
              className={nodeClassName(node)}
              data-trace-node={node.kind}
              data-trace-node-id={node.id}
            >
              <div className="trace-node-title">{nodeTitle(node)}</div>
              {time ? <div className="trace-node-time">{time}</div> : null}
              {summary ? (
                node.kind === "tool" ? (
                  <details className="trace-excerpt">
                    <summary>查看工具输出摘要</summary>
                    <pre className="trace-node-summary">{summary}</pre>
                  </details>
                ) : (
                  <div className="trace-node-summary">{summary}</div>
                )
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
