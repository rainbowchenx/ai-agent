/** Convert picker output to a display path. The server still enforces filesystem trust. */
export function toWorkspaceRelative(filePath: string, workspaceRoot: string): string | null {
  const windows = /^(?:[a-z]:[\\/]|\\\\)/i.test(workspaceRoot);
  const normalize = (path: string) => windows ? path.replace(/\\/g, "/") : path;
  const root = normalize(workspaceRoot).replace(/\/+$/, "");
  const file = normalize(filePath);
  if (!workspaceRoot || (!windows && !workspaceRoot.startsWith("/"))) return null;
  const prefix = file.slice(0, root.length + 1);
  if (windows ? prefix.toLowerCase() !== root.toLowerCase() + "/" : prefix !== root + "/") return null;
  const relative = file.slice(prefix.length);
  if (relative.split("/").some(part => !part || part === "." || part === "..")) return null;
  if (!/\.(txt|md|markdown)$/i.test(relative) || /[\r\n\0]/.test(relative)) return null;
  return relative;
}
