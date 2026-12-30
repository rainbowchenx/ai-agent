import { useSessionStore } from "@/stores/session-store";
import type { DiffReportView } from "@agent2026/shared";

const GAP_LABEL = {
  missing_old: "缺少旧文",
  missing_new: "缺少新文",
  missing_both: "两侧来源都缺失",
} as const;

export function ReportCard({
  report,
  onOpen,
}: {
  report: DiffReportView;
  onOpen: (sourceId: string) => void;
}) {
  const evidence = useSessionStore((s) => s.evidence);
  function cite(id: string) {
    const ref = evidence.find((entry) => entry.sourceId === id);
    return ref ? " · " + ref.path + " · " + ref.startLine + "–" + ref.endLine + " 行" : "";
  }
  return (
    <section data-diff-report className="rounded-md border bg-card p-3 text-sm">
      <h3 className="font-medium">比对报告</h3>
      <p className="mt-1 font-mono text-xs text-muted-foreground">
        版本 {report.version}
      </p>
      {report.malformed ? (
        <p className="mt-1 text-xs text-muted-foreground">
          报告格式不完整，已保留原回答和仍可解析的部分。
        </p>
      ) : null}
      {report.goal ? <p className="mt-2">目标：{report.goal}</p> : null}
      {report.coverage.length > 0 ? (
        <div className="mt-2">
          <div className="text-xs text-muted-foreground">资料覆盖</div>
          <ul className="mt-1 space-y-1">
            {report.coverage.map((item) => (
              <li key={item.path}>
                {item.path}
                {item.complete ? "" : " · 未完整读取"}
                {item.note ? ` · ${item.note}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-2 space-y-2">
        {report.diffs.map((item) => (
          <article key={item.id} className="rounded-md border px-2 py-2">
            <strong>{item.summary}</strong>
            {item.status && <span className="diff-status">
              {{ confirmed: "已确认", inferred: "推断", pending: "待核实" }[item.status]}
            </span>}
            {item.impact && <p>{item.impact}</p>}
            {item.gap ? (
              <div className="text-xs text-muted-foreground">
                {GAP_LABEL[item.gap]}
              </div>
            ) : null}
            <div className="mt-1 flex flex-wrap gap-2">
              {item.old ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  data-evidence-cite={item.old.sourceId}
                  onClick={() => onOpen(item.old!.sourceId)}
                >
                  旧文{cite(item.old.sourceId)}
                </button>
              ) : null}
              {item.new ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  data-evidence-cite={item.new.sourceId}
                  onClick={() => onOpen(item.new!.sourceId)}
                >
                  新文{cite(item.new.sourceId)}
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
      {report.pending.length > 0 ? (
        <p className="mt-2 text-xs">待确认：{report.pending.join("；")}</p>
      ) : null}
      {report.next.length > 0 ? (
        <p className="mt-1 text-xs">下一步：{report.next.join("；")}</p>
      ) : null}
    </section>
  );
}
