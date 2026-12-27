import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBuiltinAgentTools } from "./builtin-tools.js";

describe("createBuiltinAgentTools read_file", () => {
  let workspaceRoot = "";

  afterEach(() => {
    workspaceRoot = "";
  });

  it("reads file content under workspaceRoot", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "pi-read-file-"));
    await writeFile(join(workspaceRoot, "hello.txt"), "hello world", "utf8");

    const [readFile] = createBuiltinAgentTools(workspaceRoot, ["read_file"]);
    const result = await readFile.execute("tc-1", { path: "hello.txt" });

    expect(result.content[0]).toMatchObject({ type: "text" });
    expect(String((result.content[0] as { text: string }).text)).toContain(
      "hello world",
    );
    expect(String((result.content[0] as { text: string }).text)).toContain(
      "EVIDENCE ",
    );
    expect(result.details).toMatchObject({
      path: "hello.txt",
      excerpt: "hello world",
      complete: true,
    });
  });

  it("rejects path traversal with ../", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "pi-read-file-"));

    const [readFile] = createBuiltinAgentTools(workspaceRoot, ["read_file"]);

    await expect(
      readFile.execute("tc-2", { path: "../secret.txt" }),
    ).rejects.toThrow(/path traversal|outside workspace/i);
  });

  it("rejects sensitive credential files", async () => {
    workspaceRoot = await mkdtemp(join(tmpdir(), "pi-read-file-"));
    await writeFile(join(workspaceRoot, ".env"), "SECRET=1", "utf8");
    const [readFile] = createBuiltinAgentTools(workspaceRoot, ["read_file"]);
    await expect(readFile.execute("tc-3", { path: ".env" })).rejects.toThrow(
      /sensitive file rejected/i,
    );
  });

  it("returns only tools named in enabled, in filter order", () => {
    const tools = createBuiltinAgentTools("/tmp", ["http_fetch", "read_file"]);
    expect(tools.map((t) => t.name)).toEqual(["http_fetch", "read_file"]);
  });
});