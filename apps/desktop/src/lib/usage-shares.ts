export type UsageLike = {
  input: number;
  output: number;
  totalTokens: number;
};

export function usageShares(usage?: UsageLike | null): {
  input: number;
  output: number;
  total: number;
  inputPct: number;
  outputPct: number;
} {
  const input = Math.max(0, usage?.input ?? 0);
  const output = Math.max(0, usage?.output ?? 0);
  const total = Math.max(usage?.totalTokens ?? 0, input + output);
  if (total <= 0) {
    return { input: 0, output: 0, total: 0, inputPct: 0, outputPct: 0 };
  }
  return {
    input,
    output,
    total,
    inputPct: Math.round((input / total) * 100),
    outputPct: Math.round((output / total) * 100),
  };
}
