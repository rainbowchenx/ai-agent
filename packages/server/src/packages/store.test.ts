import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CatalogPackage } from "@agent2026/shared";
import { catalogInstallability, typesFromKeywords } from "./catalog.js";
import { filterCatalog } from "./catalog.js";
import type { PackageRegistry } from "./registry.js";
import { PackageStore } from "./store.js";
import { createTarGz } from "./tarball.js";

function catalogItem(
  name: string,
  keywords: string[],
): CatalogPackage {
  const types = typesFromKeywords(keywords);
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
    ...(install.installBlockReason
      ? { installBlockReason: install.installBlockReason }
      : {}),
  };
}

const HELLO_EXTENSION = `
import { defineTool } from "@earendil-works/pi-coding-agent";
export default function (pi) {
  pi.registerTool(defineTool({
    name: "hello",
    label: "Hello",
    description: "Greet someone",
    parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    async execute(_id, params) {
      return { content: [{ type: "text", text: "Hello " + params.name }], details: {} };
    },
  }));
  pi.registerCommand("hello", {
    description: "Say hello",
    handler: async (args, ctx) => {
      ctx.ui.notify("Hello " + (args || "world"), "info");
    },
  });
}
`;

function fakeRegistry(archives: Record<string, Buffer>): PackageRegistry {
  return {
    async searchCatalog(query) {
      const packages = [
        catalogItem("pdf-pack", ["pi-package", "skill"]),
        catalogItem("ext-only", ["pi-package", "extension"]),
      ];
      return filterCatalog(packages, query);
    },
    async listPiPackages() {
      return [
        catalogItem("pdf-pack", ["pi-package", "pi-skill"]),
        catalogItem("ext-only", ["pi-package", "extension"]),
      ];
    },
    async getLatest(name: string) {
      return {
        version: "1.0.0",
        tarball: `memory://${name}`,
        keywords:
          name === "ext-only"
            ? ["pi-package", "extension"]
            : ["pi-package", "skill"],
        description: name,
        author: "ada",
        updatedAt: "2026-12-01T00:00:00.000Z",
      };
    },
    async downloadTarball(meta) {
      const name = meta.tarball.replace("memory://", "");
      const archive = archives[name];
      if (!archive) {
        throw new Error(`missing archive ${name}`);
      }
      return archive;
    },
  };
}

describe("PackageStore", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("installs skill packages and rejects extension-only packages", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-store-"));
    const store = new PackageStore(
      dir,
      fakeRegistry({
        "pdf-pack": createTarGz({
          "package.json": JSON.stringify({ name: "pdf-pack", version: "1.0.0" }),
          "skills/pdf-tools/SKILL.md":
            "---\nname: pdf-tools\ndescription: Extract PDF text.\n---\nRead the PDF.\n",
          "prompts/review.md": "---\ndescription: Review\n---\nReview $1.\n",
        }),
        "ext-only": createTarGz({
          "package.json": JSON.stringify({
            name: "ext-only",
            version: "1.0.0",
            pi: { extensions: ["./extensions/index.ts"] },
          }),
          "extensions/index.ts": HELLO_EXTENSION,
        }),
      }),
      { installDeps: async () => undefined },
    );
    await store.load();

    const installed = await store.install("pdf-pack");
    expect(installed.skills.map((item) => item.name)).toEqual(["pdf-tools"]);
    expect(store.listEnabledPrompts().map((item) => item.name)).toEqual(["review"]);
    await expect(store.install("pdf-pack")).rejects.toThrow(/已安装/);

    const extension = await store.install("ext-only");
    expect(extension.tools.map((item) => item.name)).toEqual(["hello"]);
    expect(extension.commands.map((item) => item.name)).toEqual(["hello"]);
    expect(store.listEnabledCommands().map((item) => item.name)).toEqual(["hello"]);
    await store.setEnabled("ext-only", false);
    expect(store.listEnabledCommands()).toEqual([]);
    await store.setEnabled("ext-only", true);
    expect(store.listEnabledTools()[0]?.name).toBe("hello");
    await store.uninstall("ext-only");
    await store.install("ext-only");
    expect(store.listInstalled().map((item) => item.name)).toEqual([
      "pdf-pack",
      "ext-only",
    ]);

    await store.setEnabled("pdf-pack", false);
    expect(store.listEnabledSkills()).toEqual([]);
    await store.setEnabled("pdf-pack", true);
    expect(store.listEnabledSkills()[0]?.name).toBe("pdf-tools");
    await store.uninstall("pdf-pack");
    await store.uninstall("ext-only");
    expect(store.listInstalled()).toEqual([]);
  });

  it("installs a theme-keyword package when the pi manifest declares an extension", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-store-theme-ext-"));
    const store = new PackageStore(
      dir,
      {
        async searchCatalog(query) {
          return filterCatalog(
            [catalogItem("theme-ext", ["pi-package", "theme"])],
            query,
          );
        },
        async getLatest() {
          return {
            version: "1.0.0",
            tarball: "memory://theme-ext",
            keywords: ["pi-package", "theme"],
            description: "theme ext",
            author: "ada",
            updatedAt: "2026-12-01T00:00:00.000Z",
            pi: { extensions: ["./extensions/index.ts"] },
          };
        },
        async downloadTarball() {
          return createTarGz({
            "package.json": JSON.stringify({
              name: "theme-ext",
              version: "1.0.0",
              pi: { extensions: ["./extensions/index.ts"] },
            }),
            "extensions/index.ts": HELLO_EXTENSION,
          });
        },
      },
      { installDeps: async () => undefined },
    );
    await store.load();

    const detail = await store.getCatalogPackage("theme-ext");
    expect(detail.types).toEqual(["extension"]);
    expect(detail.installable).toBe(true);

    const installed = await store.install("theme-ext");
    expect(installed.commands.map((item) => item.name)).toEqual(["hello"]);
  });

  it("lets an extension tool wait for a bound run confirmation", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-store-tool-confirm-"));
    const store = new PackageStore(
      dir,
      fakeRegistry({
        "ext-only": createTarGz({
          "package.json": JSON.stringify({
            name: "ext-only",
            version: "1.0.0",
            pi: { extensions: ["./extensions/index.ts"] },
          }),
          "extensions/index.ts": `
            export default function (pi) {
              pi.registerTool({
                name: "ask-tool",
                label: "Ask",
                description: "Ask first",
                parameters: { type: "object", properties: {} },
                async execute(_id, _params, _signal, _onUpdate, ctx) {
                  const ok = await ctx.ui.confirm("继续？", "工具要继续吗");
                  return { content: [{ type: "text", text: ok ? "yes" : "no" }], details: {} };
                },
              });
            }
          `,
        }),
      }),
      { installDeps: async () => undefined },
    );
    await store.load();
    await store.install("ext-only");

    const unbound = await store.listAgentTools()[0]!.execute("call-1", {}, undefined);
    expect(unbound.content[0]).toMatchObject({ type: "text", text: "no" });

    const seen: Array<{ title: string; message?: string }> = [];
    store.bindRunConfirm(async (_sessionId, title, message) => {
      seen.push({ title, message });
      return true;
    });
    const bound = await store.listAgentTools()[0]!.execute("call-2", {}, undefined);
    expect(seen).toEqual([{ title: "继续？", message: "工具要继续吗" }]);
    expect(bound.content[0]).toMatchObject({ type: "text", text: "yes" });
    store.clearRunConfirm();
  });

  it("keeps a package installed when its extension fails to load", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-store-bad-ext-"));
    const store = new PackageStore(
      dir,
      fakeRegistry({
        "ext-only": createTarGz({
          "package.json": JSON.stringify({
            name: "ext-only",
            version: "1.0.0",
            pi: { extensions: ["./extensions/index.ts"] },
          }),
          "extensions/index.ts":
            "export default function () { throw new Error('boom'); }\n",
        }),
      }),
      { installDeps: async () => undefined },
    );
    await store.load();
    const installed = await store.install("ext-only");
    expect(installed.warnings.join(" ")).toMatch(/boom|加载/);
    expect(installed.tools).toEqual([]);
  });

  it("filters the cached catalog by alias types and updates installed packages", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-store-"));
    let version = "1.0.0";
    const registry = fakeRegistry({
      "pdf-pack": createTarGz({
        "package.json": JSON.stringify({ name: "pdf-pack", version: "1.0.0" }),
        "skills/pdf-tools/SKILL.md":
          "---\nname: pdf-tools\ndescription: Extract PDF text.\n---\nRead the PDF.\n",
      }),
    });
    const originalLatest = registry.getLatest.bind(registry);
    registry.getLatest = async (name: string) => ({
      ...(await originalLatest(name)),
      version,
      tarball: `memory://${name}`,
    });
    registry.downloadTarball = async (meta) =>
      createTarGz({
        "package.json": JSON.stringify({ name: "pdf-pack", version: meta.version }),
        "skills/pdf-tools/SKILL.md":
          "---\nname: pdf-tools\ndescription: Extract PDF text.\n---\nRead the PDF.\n",
      });
    const store = new PackageStore(dir, registry);
    await store.load();

    const first = await store.getCatalog({ type: "skill", page: 1 });
    expect(first.syncing).toBe(true);
    let cached = first;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      cached = await store.getCatalog({ q: "pdf", type: "skill", page: 1 });
      if (!cached.syncing) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(cached.items.map((item) => item.name)).toEqual(["pdf-pack"]);
    expect(cached.total).toBe(1);

    const installable = await store.getCatalog({ installable: true, page: 1 });
    expect(installable.items.map((item) => item.name)).toEqual(["pdf-pack", "ext-only"]);
    expect(installable.total).toBe(2);

    await store.install("pdf-pack");
    version = "1.1.0";
    const updated = await store.update("pdf-pack");
    expect(updated.version).toBe("1.1.0");
    expect(store.listEnabledSkills()[0]?.name).toBe("pdf-tools");
  });
});
