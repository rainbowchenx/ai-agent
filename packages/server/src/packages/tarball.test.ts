import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTarGz, extractNpmTarball } from "./tarball.js";

describe("extractNpmTarball", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("extracts package files and rejects parent traversal", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-tar-"));
    const archive = createTarGz({
      "package.json": "{\"name\":\"demo\"}",
      "skills/pdf-tools/SKILL.md": "hello",
    });
    const root = await extractNpmTarball(archive, dir);
    expect(await readFile(join(root, "skills", "pdf-tools", "SKILL.md"), "utf8")).toBe(
      "hello",
    );

    await expect(
      extractNpmTarball(
        createTarGz({ "../escape.txt": "nope" }, ""),
        join(dir, "bad"),
      ),
    ).rejects.toThrow(/escapes/);
  });
});
