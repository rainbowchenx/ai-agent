import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { PackageStore } from "./store.js";

const READ_SKILL_PARAMETERS = {
  type: "object",
  properties: {
    skill: { type: "string" },
    path: { type: "string" },
  },
  required: ["skill"],
  additionalProperties: false,
};

export function createReadSkillTool(store: PackageStore): AgentTool {
  return {
    name: "read_skill",
    label: "Read Skill",
    description:
      "Read a UTF-8 text file from an enabled skill directory. path is relative to that skill and defaults to SKILL.md.",
    parameters: READ_SKILL_PARAMETERS,
    execute: async (_toolCallId, params) => {
      const args = params as { skill?: string; path?: string };
      const skill = String(args.skill ?? "").trim();
      if (!skill) {
        throw new Error("read_skill: skill must be a non-empty string");
      }
      const relative = String(args.path ?? "SKILL.md").trim() || "SKILL.md";
      const text = await store.readSkillFile(skill, relative);
      return {
        content: [{ type: "text", text }],
        details: { skill, path: relative },
      };
    },
  };
}
