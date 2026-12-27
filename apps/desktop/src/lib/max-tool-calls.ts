export const DEFAULT_MAX_TOOL_CALLS = 20;
export const DEFAULT_MAX_TOOL_CALLS_SLIDER_MAX = 100;

export function parseMaxToolCalls(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return DEFAULT_MAX_TOOL_CALLS;
  }
  return parsed;
}

export function maxToolCallsSliderMax(value: number | null): number {
  if (value != null && value > DEFAULT_MAX_TOOL_CALLS_SLIDER_MAX) {
    return value;
  }
  return DEFAULT_MAX_TOOL_CALLS_SLIDER_MAX;
}
