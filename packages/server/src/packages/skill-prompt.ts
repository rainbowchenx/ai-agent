import type { InstalledSkill } from "@agent2026/shared";

export function formatSkillsForPrompt(skills: InstalledSkill[]): string {
  const visible = skills.filter((skill) => !skill.disableModelInvocation);
  if (visible.length === 0) {
    return "";
  }
  const lines = [
    "The following skills provide specialized instructions for specific tasks.",
    "Use the read_skill tool to load a skill's file when the task matches its description.",
    "Pass the skill name and a path relative to that skill directory.",
    "",
    "<available_skills>",
  ];
  for (const skill of visible) {
    lines.push("  <skill>");
    lines.push(`    <name>${escapeXml(skill.name)}</name>`);
    lines.push(`    <description>${escapeXml(skill.description)}</description>`);
    lines.push("  </skill>");
  }
  lines.push("</available_skills>");
  return lines.join("\n");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
