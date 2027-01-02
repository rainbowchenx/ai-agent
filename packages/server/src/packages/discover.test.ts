import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverPackageResources } from "./discover.js";

describe("discoverPackageResources", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("loads conventional skills and prompts and skips broken skills", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-discover-"));
    await mkdir(join(dir, "skills", "pdf-tools"), { recursive: true });
    await mkdir(join(dir, "skills", "broken"), { recursive: true });
    await mkdir(join(dir, "prompts"), { recursive: true });
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ name: "pdf-pack", version: "1.0.0" }),
    );
    await writeFile(
      join(dir, "skills", "pdf-tools", "SKILL.md"),
      "---\nname: pdf-tools\ndescription: Extract PDF text.\n---\nRead the PDF.\n",
    );
    await writeFile(
      join(dir, "skills", "broken", "SKILL.md"),
      "---\nname: broken\n---\nNo description.\n",
    );
    await writeFile(
      join(dir, "prompts", "review.md"),
      "---\ndescription: Review a file\nargument-hint: \"[path]\"\n---\nReview $1.\n",
    );
    await writeFile(join(dir, "prompts", "compact.md"), "Nope.\n");

    const found = await discoverPackageResources(dir, "pdf-pack");
    expect(found.skills.map((item) => item.name)).toEqual(["pdf-tools"]);
    expect(found.prompts.map((item) => item.name)).toEqual(["review"]);
    expect(found.warnings.length).toBeGreaterThan(0);
  });

  it("finds extension entries from the pi manifest and conventional folders", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-discover-ext-"));
    await mkdir(join(dir, "extensions"), { recursive: true });
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({
        name: "hello-ext",
        version: "1.0.0",
        pi: { extensions: ["./extensions/index.ts"] },
      }),
    );
    await writeFile(
      join(dir, "extensions", "index.ts"),
      "export default function () {}\n",
    );

    const found = await discoverPackageResources(dir, "hello-ext");
    expect(found.extensions.map((item) => item.replace(/\\/g, "/"))).toEqual([
      expect.stringContaining("extensions/index.ts"),
    ]);
  });
});
