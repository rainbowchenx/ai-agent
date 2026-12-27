import { describe, expect, it } from "vitest";
import {
  COMPOSER_COMMANDS,
  applyMention,
  exactSlashCommand,
  filterCommands,
  findAtMention,
  findSlashQuery,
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
});
