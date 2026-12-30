import { expect, it } from "vitest";
import { toWorkspaceRelative } from "./workspace-attachment";

it("keeps the file's case and accepts a trailing workspace separator", () => {
  expect(toWorkspaceRelative("C:/Work/Notes/Hello.md", "c:/work/")).toBe("Notes/Hello.md");
  expect(toWorkspaceRelative("/work/Notes.md", "/work")).toBe("Notes.md");
});

it.each(["/Work/a.txt", "/work/a/../b.txt", "/work2/a.txt", "/work/a.png", "/work"])(
  "rejects invalid picker output %s", (file) => expect(toWorkspaceRelative(file, "/work")).toBeNull(),
);
