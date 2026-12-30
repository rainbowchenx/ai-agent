import type { MessageUsage } from "@agent2026/shared";
import { usageShares } from "@/lib/usage-shares";

type UsageMeterProps = {
  usage?: MessageUsage | null;
  compact?: boolean;
};

export function UsageMeter({ usage, compact = false }: UsageMeterProps) {
  const shares = usageShares(usage);
  const cache = usage ? usage.cacheRead + usage.cacheWrite : 0;
  return (
    <div
      className={`usage-meter${compact ? " compact" : ""}`}
      data-usage-meter
      aria-label={`输入 ${shares.input}，输出 ${shares.output}，缓存 ${cache}，合计 ${shares.total}`}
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
        {cache > 0 && shares.total > 0 && (
          <span style={{ background: "var(--muted-foreground)", width: `${cache / shares.total * 100}%` }} />
        )}
      </div>
      {compact ? null : (
        <div className="usage-meter-legend">
          <span>输入 {shares.input}</span>
          <span>输出 {shares.output}</span>
          {cache > 0 && <span>缓存 {cache}</span>}
          <span>合计 {shares.total}</span>
        </div>
      )}
    </div>
  );
}
