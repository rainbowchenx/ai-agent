export function permissionGrantKey(input: {
  toolName: string;
  arguments: unknown;
  workspaceRoot?: string;
}): string {
  const args =
    input.arguments && typeof input.arguments === "object"
      ? (input.arguments as Record<string, unknown>)
      : {};
  if (
    input.toolName === "read_file" ||
    input.toolName === "list_dir" ||
    input.toolName === "search_text"
  ) {
    return `${input.toolName}:${input.workspaceRoot ?? ""}`;
  }
  if (input.toolName === "http_fetch") {
    const rawUrl = typeof args.url === "string" ? args.url : "";
    const method =
      typeof args.method === "string" ? args.method.toUpperCase() : "GET";
    let origin = rawUrl;
    try {
      origin = new URL(rawUrl).origin;
    } catch {
      // keep raw url when it is not parseable
    }
    return `http_fetch:${origin}:${method}`;
  }
  return `${input.toolName}:${JSON.stringify(args)}:${input.workspaceRoot ?? ""}`;
}
