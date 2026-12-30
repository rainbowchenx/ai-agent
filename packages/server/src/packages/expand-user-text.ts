import type { PackageStore } from "./store.js";

export async function expandUserText(
  text: string,
  store: PackageStore,
): Promise<string> {
  const trimmed = text.trim();
  const skillMatch = trimmed.match(/^\/skill:([a-z0-9]+(?:-[a-z0-9]+)*)(?:\s+([\s\S]+))?$/);
  if (skillMatch) {
    const name = skillMatch[1] ?? "";
    const args = skillMatch[2]?.trim() ?? "";
    const skill = store.getEnabledSkill(name);
    if (!skill) {
      throw new Error(`未找到已启用的 skill：${name}`);
    }
    const body = (await store.readSkillFile(name, "SKILL.md")).trim();
    return args ? `${body}\n\n${args}` : body;
  }

  const promptMatch = trimmed.match(/^\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\s+([\s\S]+))?$/);
  if (!promptMatch) {
    return text;
  }
  const prompt = store.getEnabledPrompt(promptMatch[1] ?? "");
  if (!prompt) {
    return text;
  }
  return expandPrompt(prompt.body, promptMatch[2] ?? "");
}

export function expandPrompt(template: string, argText: string): string {
  const args = splitArgs(argText);
  const all = args.join(" ");
  return template
    .replace(/\$\{@:(\d+):(\d+)\}/g, (_match, start: string, length: string) =>
      args.slice(Number(start) - 1, Number(start) - 1 + Number(length)).join(" "),
    )
    .replace(/\$\{@:(\d+)\}/g, (_match, start: string) =>
      args.slice(Number(start) - 1).join(" "),
    )
    .replace(/\$\{(\d+):-([^}]*)\}/g, (_match, index: string, fallback: string) => {
      const value = args[Number(index) - 1];
      return value && value.length > 0 ? value : fallback;
    })
    .replace(/\$\{@:-([^}]*)\}/g, (_match, fallback: string) =>
      all.length > 0 ? all : fallback,
    )
    .replace(/\$ARGUMENTS|\$@/g, all)
    .replace(/\$(\d+)/g, (_match, index: string) => args[Number(index) - 1] ?? "");
}

function splitArgs(input: string): string[] {
  const args: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match = pattern.exec(input);
  while (match) {
    args.push(match[1] ?? match[2] ?? match[3] ?? "");
    match = pattern.exec(input);
  }
  return args;
}
