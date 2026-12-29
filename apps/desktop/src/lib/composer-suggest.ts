import type { InstalledPrompt, InstalledSkill } from "@agent2026/shared";

export type ComposerCommand = {
  id: string;
  label: string;
  hint: string;
  kind: "local" | "insert";
};

export const COMPOSER_COMMANDS: ComposerCommand[] = [
  {
    id: "compact",
    label: "/compact",
    hint: "压缩当前会话上下文",
    kind: "local",
  },
  {
    id: "help",
    label: "/help",
    hint: "查看可用命令。当前没有已安装的 skill",
    kind: "local",
  },
];

export const COMPOSER_HELP_TEXT =
  "可用命令：/compact 压缩上下文；/help 查看帮助。当前没有已安装的 skill。";

export function composerHelpText(skills: InstalledSkill[]): string {
  if (skills.length === 0) {
    return COMPOSER_HELP_TEXT;
  }
  const listed = skills.map((skill) => `/skill:${skill.name}`).join("、");
  return `可用命令：/compact 压缩上下文；/help 查看帮助。已安装 skill：${listed}。`;
}

export function mergeComposerCommands(
  skills: InstalledSkill[],
  prompts: InstalledPrompt[],
): ComposerCommand[] {
  const helpHint =
    skills.length === 0
      ? "查看可用命令。当前没有已安装的 skill"
      : `查看可用命令。已安装 ${skills.length} 个 skill`;
  return [
    COMPOSER_COMMANDS[0]!,
    {
      id: "help",
      label: "/help",
      hint: helpHint,
      kind: "local",
    },
    ...prompts.map((prompt) => ({
      id: `prompt:${prompt.name}`,
      label: `/${prompt.name}`,
      hint: prompt.argumentHint
        ? `${prompt.description} ${prompt.argumentHint}`
        : prompt.description,
      kind: "insert" as const,
    })),
    ...skills.map((skill) => ({
      id: `skill:${skill.name}`,
      label: `/skill:${skill.name}`,
      hint: skill.description,
      kind: "insert" as const,
    })),
  ];
}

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

export function filterCommands(
  query: string,
  commands: ComposerCommand[] = COMPOSER_COMMANDS,
): ComposerCommand[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return commands;
  }
  return commands.filter(
    (item) =>
      item.id.includes(needle) ||
      item.label.slice(1).includes(needle) ||
      item.hint.toLowerCase().includes(needle),
  );
}

export function exactSlashCommand(
  value: string,
): "compact" | "help" | null {
  const trimmed = value.trim();
  if (trimmed === "/compact") {
    return "compact";
  }
  if (trimmed === "/help") {
    return "help";
  }
  return null;
}
