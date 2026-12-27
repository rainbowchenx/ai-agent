export type ComposerCommand = {
  id: "compact" | "help";
  label: string;
  hint: string;
};

export const COMPOSER_COMMANDS: ComposerCommand[] = [
  {
    id: "compact",
    label: "/compact",
    hint: "压缩当前会话上下文",
  },
  {
    id: "help",
    label: "/help",
    hint: "查看可用命令。当前没有已安装的 skill",
  },
];

export const COMPOSER_HELP_TEXT =
  "可用命令：/compact 压缩上下文；/help 查看帮助。当前没有已安装的 skill。";

export function findAtMention(
  value: string,
  cursor: number,
): { start: number; query: string } | null {
  const before = value.slice(0, Math.max(0, cursor));
  const match = before.match(/(^|[\s])@([^\s@]*)$/);
  if (!match) {
    return null;
  }
  const query = match[2] ?? "";
  const start = before.length - query.length - 1;
  return { start, query };
}

export function applyMention(
  value: string,
  start: number,
  cursor: number,
  path: string,
): string {
  return `${value.slice(0, start)}${path} ${value.slice(cursor)}`;
}

export function findSlashQuery(value: string): string | null {
  if (!value.startsWith("/") || value.includes("\n")) {
    return null;
  }
  if (/\s/.test(value.slice(1))) {
    return null;
  }
  return value.slice(1);
}

export function filterCommands(query: string): ComposerCommand[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return COMPOSER_COMMANDS;
  }
  return COMPOSER_COMMANDS.filter(
    (item) =>
      item.id.includes(needle) ||
      item.label.slice(1).includes(needle) ||
      item.hint.toLowerCase().includes(needle),
  );
}

export function exactSlashCommand(
  value: string,
): ComposerCommand["id"] | null {
  const trimmed = value.trim();
  if (trimmed === "/compact") {
    return "compact";
  }
  if (trimmed === "/help") {
    return "help";
  }
  return null;
}
