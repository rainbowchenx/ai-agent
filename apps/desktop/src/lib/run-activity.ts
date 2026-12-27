export function shouldShowRunActivity(
  status: string,
  items: Array<{ kind: string; content?: string; streaming?: boolean }>,
): boolean {
  if (status !== "running") {
    return false;
  }
  return !items.some(
    (item) =>
      item.kind === "assistant" &&
      item.streaming === true &&
      Boolean(item.content),
  );
}
