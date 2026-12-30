import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CatalogPackage } from "@agent2026/shared";
import { assembleRuntime } from "../assemble/runtime.js";
import { defaultAppConfig } from "@agent2026/shared";
import { createFauxAppModels } from "../pi/test-runtime.js";
import { catalogInstallability, typesFromKeywords } from "./catalog.js";
import { expandUserText } from "./expand-user-text.js";
import { createReadSkillTool } from "./read-skill-tool.js";
import type { PackageRegistry } from "./registry.js";
import { PackageStore } from "./store.js";
import { createTarGz } from "./tarball.js";

function catalogItem(name: string): CatalogPackage {
  const types = typesFromKeywords(["pi-package", "skill"]);
  const install = catalogInstallability(types);
  return {
    name,
    version: "1.0.0",
    description: name,
    author: "ada",
    downloadsMonthly: 1,
    updatedAt: "2026-12-01T00:00:00.000Z",
    types,
    installable: install.installable,
  };
}

describe("read_skill and user text expansion", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("reads enabled skills, rejects jail escapes, and expands /skill", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-read-skill-"));
    const registry: PackageRegistry = {
      async searchCatalog() {
        return { items: [catalogItem("pdf-pack")], total: 1 };
      },
      async getLatest() {
        return {
          version: "1.0.0",
          tarball: "memory://pdf-pack",
          keywords: ["pi-package", "skill"],
          description: "pdf-pack",
          author: "ada",
          updatedAt: "2026-12-01T00:00:00.000Z",
        };
      },
      async downloadTarball() {
        return createTarGz({
          "package.json": JSON.stringify({ name: "pdf-pack", version: "1.0.0" }),
          "skills/pdf-tools/SKILL.md":
            "---\nname: pdf-tools\ndescription: Extract PDF text.\n---\nRead the PDF.\n",
          "skills/pdf-tools/notes.md": "notes",
        });
      },
    };
    const store = new PackageStore(dir, registry);
    await store.load();
    await store.install("pdf-pack");

    const tool = createReadSkillTool(store);
    await expect(
      tool.execute("call-1", { skill: "pdf-tools" }, undefined),
    ).resolves.toMatchObject({
      content: [{ type: "text", text: expect.stringContaining("Read the PDF.") }],
    });
    await expect(
      tool.execute("call-2", { skill: "pdf-tools", path: "../secret.txt" }, undefined),
    ).rejects.toThrow(/escapes/);

    await expect(expandUserText("/skill:pdf-tools extract a.pdf", store)).resolves.toContain(
      "extract a.pdf",
    );

    const { models } = createFauxAppModels();
    const runtime = assembleRuntime({
      config: defaultAppConfig(),
      workspaceRoot: dir,
      models,
      enabledSkills: store.listEnabledSkills(),
      readSkillTool: tool,
    });
    expect(runtime.tools.map((item) => item.name)).toContain("read_skill");
    expect(runtime.systemPrompt).toContain("<name>pdf-tools</name>");

    const empty = assembleRuntime({
      config: defaultAppConfig(),
      workspaceRoot: dir,
      models,
    });
    expect(empty.tools.map((item) => item.name)).not.toContain("read_skill");
  });
});
