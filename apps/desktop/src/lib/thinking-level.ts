import type { ThinkingLevel } from "@agent2026/shared";

export const THINKING_LEVEL_OPTIONS: Array<{
  value: ThinkingLevel;
  label: string;
}> = [
  { value: "off", label: "关闭" },
  { value: "minimal", label: "最小" },
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
  { value: "xhigh", label: "极高" },
  { value: "max", label: "最大" },
];

export function resolveThinkingLevel(
  value: string | undefined,
): ThinkingLevel {
  return THINKING_LEVEL_OPTIONS.some((option) => option.value === value)
    ? (value as ThinkingLevel)
    : "off";
}

export function thinkingLevelIndex(level: ThinkingLevel): number {
  const index = THINKING_LEVEL_OPTIONS.findIndex(
    (option) => option.value === level,
  );
  return index >= 0 ? index : 0;
}

export function thinkingLevelFromIndex(index: number): ThinkingLevel {
  if (index <= 0) {
    return "off";
  }
  const last = THINKING_LEVEL_OPTIONS.length - 1;
  return THINKING_LEVEL_OPTIONS[Math.min(index, last)]?.value ?? "max";
}

export function thinkingLevelLabel(level: ThinkingLevel): string {
  return (
    THINKING_LEVEL_OPTIONS.find((option) => option.value === level)?.label ??
    "关闭"
  );
}

export function clampThinkingLevel(
  level: ThinkingLevel,
  supported: readonly ThinkingLevel[] | undefined,
): ThinkingLevel {
  if (!supported || supported.length === 0) {
    return level;
  }
  if (supported.includes(level)) {
    return level;
  }
  const requestedIndex = thinkingLevelIndex(level);
  for (let index = requestedIndex; index < THINKING_LEVEL_OPTIONS.length; index += 1) {
    const candidate = THINKING_LEVEL_OPTIONS[index]?.value;
    if (candidate && supported.includes(candidate)) {
      return candidate;
    }
  }
  for (let index = requestedIndex - 1; index >= 0; index -= 1) {
    const candidate = THINKING_LEVEL_OPTIONS[index]?.value;
    if (candidate && supported.includes(candidate)) {
      return candidate;
    }
  }
  return supported[0] ?? "off";
}
