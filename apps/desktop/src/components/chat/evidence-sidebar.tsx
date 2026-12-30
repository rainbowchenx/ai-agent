import type { SessionPreviewResponse } from "@agent2026/shared";
import { Glass } from "open-glass-ui";

export function EvidenceSidebar({
  preview,
  onClose,
}: {
  preview: SessionPreviewResponse;
  onClose: () => void;
}) {
  return (
    <Glass
      as="aside"
      className="panel trace-sidebar"
      material="regular"
      data-evidence-sidebar=""
      aria-label="原文预览"
    >
      <div className="panel-header">
        <div className="font-mono text-xs">
          {preview.path}:{preview.startLine}-{preview.endLine}
          {preview.stale ? (
            <span data-evidence-stale className="ml-2">
              引用已过期
            </span>
          ) : null}
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onClose}
        >
          关闭
        </button>
      </div>
      {preview.stale && <p className="stale-note" role="status">文件已变更，请重新核对后再使用这条结论。</p>}
      <pre
        data-evidence-preview
        className="overflow-auto whitespace-pre-wrap p-3 text-xs"
      >
        {preview.excerpt}
      </pre>
    </Glass>
  );
}
