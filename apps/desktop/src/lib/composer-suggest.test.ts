import { describe, expect, it } from "vitest";
import {
  COMPOSER_COMMANDS,
  applyMention,
  composerHelpText,
  exactSlashCommand,
  filterCommands,
  findAtMention,
  findSlashQuery,
  mergeComposerCommands,
} from "./composer-suggest.js";

describe("composer suggestions", () => {
  it("detects an @ mention at the cursor", () => {
    expect(findAtMention("请看 @src/ap", 10)).toEqual({
      start: 3,
      query: "src/ap",
    });
    expect(findAtMention("hello", 5)).toBeNull();
    expect(findAtMention("email@x", 7)).toBeNull();
  });

  it("replaces the mention token with a workspace path", () => {
    expect(applyMention("请看 @src", 3, 7, "src/app.ts")).toBe(
      "请看 src/app.ts ",
    );
  });

  it("detects a leading slash command query", () => {
    expect(findSlashQuery("/com")).toBe("com");
    expect(findSlashQuery("/")).toBe("");
    expect(findSlashQuery("hello /com")).toBeNull();
  });

  it("filters compact and help commands and has no skill library", () => {
    expect(filterCommands("com").map((item) => item.id)).toEqual(["compact"]);
    expect(filterCommands("").map((item) => item.id)).toEqual([
      "compact",
      "help",
    ]);
    expect(COMPOSER_COMMANDS.map((item) => item.id)).toEqual(["compact", "help"]);
    expect(exactSlashCommand(" /compact ")).toBe("compact");
    expect(exactSlashCommand("/help")).toBe("help");
    expect(exactSlashCommand("please /compact")).toBeNull();
  });

  it("merges installed skills and prompts into slash commands", () => {
    const commands = mergeComposerCommands(
      [
        {
          name: "pdf-tools",
          description: "Extract PDF text.",
          packageName: "pdf-pack",
          disableModelInvocation: false,
        },
      ],
      [
        {
          name: "review",
          description: "Review a file",
          packageName: "pdf-pack",
        },
      ],
    );
    expect(commands.map((item) => item.label)).toEqual([
      "/compact",
      "/help",
      "/review",
      "/skill:pdf-tools",
    ]);
    expect(filterCommands("pdf", commands).map((item) => item.id)).toEqual([
      "skill:pdf-tools",
    ]);
    expect(composerHelpText([])).toContain("没有已安装的 skill");
    expect(
      composerHelpText([
        {
          name: "pdf-tools",
          description: "Extract PDF text.",
          packageName: "pdf-pack",
          disableModelInvocation: false,
        },
      ]),
    ).toContain("/skill:pdf-tools");
  });

  it("merges extension commands into slash commands", () => {
    const commands = mergeComposerCommands([], [], [
      { name: "hello", description: "Say hello", packageName: "hello-ext" },
    ]);
    expect(commands.map((item) => item.label)).toContain("/hello");
    expect(composerHelpText([])).toContain("没有已安装的 skill");
    expect(
      composerHelpText([], [
        { name: "hello", description: "Say hello", packageName: "hello-ext" },
      ]),
    ).toContain("/hello");
  });
});
