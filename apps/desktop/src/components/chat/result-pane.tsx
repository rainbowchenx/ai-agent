import { useMemo, useState } from "react";
import {
  renderSafeMarkdown,
  reportToMarkdown,
} from "@agent2026/shared";
import { useSessionStore } from "@/stores/session-store";
import { ReportCard } from "./report-card";

export function ResultPane() {
  const report = useSessionStore((s) => s.report);
  const evidence = useSessionStore((s) => s.evidence);
  const openEvidencePreview = useSessionStore((s) => s.openEvidencePreview);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const markdown = useMemo(
    () => (report ? reportToMarkdown(report, { evidence }) : ""),
    [report, evidence],
  );

  if (!report) {
    return (
      <div data-result-pane className="p-6 text-sm text-muted-foreground">
        还没有可核对的比对报告。
      </div>
    );
  }

  return (
    <div data-result-pane className="space-y-3 p-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-report-copy
          onClick={() => {
            void navigator.clipboard.writeText(markdown).then(() => {
              setHint("已复制报告");
            }).catch(() => setHint("无法复制，请检查剪贴板权限或导出报告"));
          }}
        >
          复制
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-report-preview
          onClick={() => setPreviewOpen((value) => !value)}
        >
          {previewOpen ? "隐藏预览" : "预览"}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-report-export
          onClick={() => {
            void window.agentDesktop
              .saveReportFile(`report-${report.version}.md`, markdown)
              .then((saved) => {
                setHint(saved ? "已导出报告" : null);
              })
              .catch((err: unknown) => {
                setHint(err instanceof Error ? err.message : String(err));
              });
          }}
        >
          导出
        </button>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </div>
      <ReportCard
        report={report}
        onOpen={(sourceId) => {
          void openEvidencePreview(sourceId);
        }}
      />
      {previewOpen ? (
        <div
          data-report-markdown
          className="rounded-md border p-3 text-sm"
          dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(markdown) }}
        />
      ) : null}
    </div>
  );
}
