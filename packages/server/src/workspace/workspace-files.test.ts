import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  hashContent,
  listWorkspaceDir,
  readWorkspaceText,
  searchWorkspaceFiles,
  searchWorkspaceText,
} from "./workspace-files.js";

describe("workspace files", () => {
  it("lists visible files and skips ignored or sensitive names", async () => {
    const root = await mkdtemp(join(tmpdir(), "ws-list-"));
    await writeFile(join(root, "readme.md"), "hello", "utf8");
    await writeFile(join(root, ".env"), "SECRET=1", "utf8");
    await mkdir(join(root, "node_modules"));
    await writeFile(join(root, "node_modules", "pkg.js"), "x", "utf8");

    const listed = await listWorkspaceDir(root, { path: "." });
    expect(listed.entries.map((item) => item.path).sort()).toEqual(["readme.md"]);
    expect(listed.complete).toBe(true);
  });

  it("pages directory listings", async () => {
    const root = await mkdtemp(join(tmpdir(), "ws-page-"));
    await writeFile(join(root, "a.txt"), "a", "utf8");
    await writeFile(join(root, "b.txt"), "b", "utf8");
    await writeFile(join(root, "c.txt"), "c", "utf8");

    const listed = await listWorkspaceDir(root, { path: ".", offset: 1, limit: 1 });
    expect(listed.entries).toHaveLength(1);
    expect(listed.complete).toBe(false);
    expect(listed.nextOffset).toBe(2);
  });

  it("searches utf-8 text and reports truncated pages", async () => {
    const root = await mkdtemp(join(tmpdir(), "ws-search-"));
    await writeFile(join(root, "one.md"), "alpha permission\n", "utf8");
    await writeFile(join(root, "two.md"), "beta permission\n", "utf8");

    const found = await searchWorkspaceText(root, {
      query: "permission",
      limit: 1,
    });
    expect(found.hits).toHaveLength(1);
    expect(found.hits[0]?.path).toMatch(/one\.md|two\.md/);
    expect(found.complete).toBe(false);
  });

  it("reads a line range and marks truncated files incomplete", async () => {
    const root = await mkdtemp(join(tmpdir(), "ws-read-"));
    await writeFile(join(root, "notes.md"), "one\ntwo\nthree\n", "utf8");

    const slice = await readWorkspaceText(root, {
      path: "notes.md",
      startLine: 2,
      endLine: 2,
    });
    expect(slice.excerpt).toBe("two");
    expect(slice.startLine).toBe(2);
    expect(slice.endLine).toBe(2);
    expect(slice.version).toBe(hashContent("one\ntwo\nthree\n"));
    expect(slice.complete).toBe(true);
  });

  it("marks oversized files as incomplete", async () => {
    const root = await mkdtemp(join(tmpdir(), "ws-oversize-"));
    await writeFile(join(root, "big.md"), `${"a".repeat(64)}\nsecond\n`, "utf8");
    const read = await readWorkspaceText(root, {
      path: "big.md",
      maxFileBytes: 16,
    });
    expect(read.complete).toBe(false);
    expect(read.excerpt.length).toBeLessThanOrEqual(16);
  });

  it("rejects path escape", async () => {
    const root = await mkdtemp(join(tmpdir(), "ws-escape-"));
    await expect(
      readWorkspaceText(root, { path: "../secret.txt" }),
    ).rejects.toThrow(/path traversal|outside workspace/i);
  });

  it("rejects a symlink that resolves outside the workspace", async () => {
    const root = await mkdtemp(join(tmpdir(), "ws-link-"));
    const outside = await mkdtemp(join(tmpdir(), "ws-outside-"));
    await writeFile(join(outside, "secret.txt"), "hidden", "utf8");
    try {
      await symlink(join(outside, "secret.txt"), join(root, "alias.txt"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        return;
      }
      throw error;
    }
    await expect(
      readWorkspaceText(root, { path: "alias.txt" }),
    ).rejects.toThrow(/outside workspace|path traversal/i);
  });

  it("rejects a Windows directory junction that leaves the workspace", async () => {
    if (process.platform !== "win32") {
      return;
    }
    const root = await mkdtemp(join(tmpdir(), "ws-junc-"));
    const outside = await mkdtemp(join(tmpdir(), "ws-junc-out-"));
    await writeFile(join(outside, "secret.txt"), "hidden", "utf8");
    try {
      await symlink(outside, join(root, "linked"), "junction");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        return;
      }
      throw error;
    }
    await expect(
      readWorkspaceText(root, { path: "linked/secret.txt" }),
    ).rejects.toThrow(/outside workspace|path traversal/i);
  });

  it("does not search or list through a symlink that leaves the workspace", async () => {
    const root = await mkdtemp(join(tmpdir(), "ws-search-link-"));
    const outside = await mkdtemp(join(tmpdir(), "ws-search-out-"));
    await writeFile(join(root, "inside.md"), "inside token\n", "utf8");
    await writeFile(join(outside, "secret.md"), "outside token\n", "utf8");
    try {
      await symlink(join(outside, "secret.md"), join(root, "alias.md"));
      await symlink(
        outside,
        join(root, "linked"),
        process.platform === "win32" ? "junction" : "dir",
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        return;
      }
      throw error;
    }

    const listed = await listWorkspaceDir(root, { path: "." });
    expect(listed.entries.map((item) => item.path).sort()).toEqual(["inside.md"]);

    const found = await searchWorkspaceText(root, { query: "token" });
    expect(found.hits.map((hit) => hit.path)).toEqual(["inside.md"]);
    expect(found.hits.some((hit) => hit.excerpt.includes("outside"))).toBe(false);
  });

  it("lists mention files matching a query and skips ignored names", async () => {
    const root = await mkdtemp(join(tmpdir(), "ws-mention-"));
    await writeFile(join(root, "readme.md"), "hello", "utf8");
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "app.ts"), "export {}", "utf8");
    await writeFile(join(root, ".env"), "SECRET=1", "utf8");
    await mkdir(join(root, "node_modules"));
    await writeFile(join(root, "node_modules", "pkg.js"), "x", "utf8");

    const listed = await searchWorkspaceFiles(root, { query: "app" });
    expect(listed.files.map((item) => item.path)).toEqual(["src/app.ts"]);

    const all = await searchWorkspaceFiles(root, { query: "" });
    expect(all.files.map((item) => item.path).sort()).toEqual([
      "readme.md",
      "src/app.ts",
    ]);
  });
});
