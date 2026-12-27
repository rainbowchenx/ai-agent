import type { MessageUsage } from "@agent2026/shared";
import { usageShares } from "@/lib/usage-shares";

type UsageMeterProps = {
  usage?: MessageUsage | null;
  compact?: boolean;
};

export function UsageMeter({ usage, compact = false }: UsageMeterProps) {
  const shares = usageShares(usage);
  return (
    <div
      className={`usage-meter${compact ? " compact" : ""}`}
      data-usage-meter
      aria-label={`输入 ${shares.input}，输出 ${shares.output}，合计 ${shares.total}`}
    >
      <div className="usage-meter-track" aria-hidden>
        <span
          className="usage-meter-input"
          style={{ width: `${shares.inputPct}%` }}
        />
        <span
          className="usage-meter-output"
          style={{ width: `${shares.outputPct}%` }}
        />
      </div>
      {compact ? null : (
        <div className="usage-meter-legend">
          <span>输入 {shares.input}</span>
          <span>输出 {shares.output}</span>
          <span>合计 {shares.total}</span>
        </div>
      )}
    </div>
  );
}
