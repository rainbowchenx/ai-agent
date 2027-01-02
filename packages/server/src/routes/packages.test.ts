import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CatalogPackage, ListCatalogResponse } from "@agent2026/shared";
import { createApp } from "../app.js";
import {
  catalogInstallability,
  filterCatalog,
  typesFromKeywords,
} from "../packages/catalog.js";
import type { PackageRegistry } from "../packages/registry.js";
import { createTarGz } from "../packages/tarball.js";
import { createFauxAppModels, piTestPaths } from "../pi/test-runtime.js";

function catalogItem(name: string, keywords: string[]): CatalogPackage {
  const types = typesFromKeywords(keywords);
  const install = catalogInstallability(types);
  return {
    name,
    version: "1.0.0",
    description: `${name} description`,
    author: "ada",
    downloadsMonthly: 3,
    updatedAt: "2026-12-01T00:00:00.000Z",
    types,
    installable: install.installable,
    ...(install.installBlockReason
      ? { installBlockReason: install.installBlockReason }
      : {}),
  };
}

function fakeRegistry(): PackageRegistry {
    const archives: Record<string, Buffer> = {
    "theme-ext": createTarGz({
      "package.json": JSON.stringify({
        name: "theme-ext",
        version: "1.0.0",
        pi: { extensions: ["./extensions/index.ts"] },
      }),
      "extensions/index.ts": `
        export default function (pi) {
          pi.registerCommand("hello", {
            description: "Say hello",
            handler: async () => "ok",
          });
        }
      `,
    }),
    "pdf-pack": createTarGz({
      "package.json": JSON.stringify({ name: "pdf-pack", version: "1.0.0" }),
      "skills/pdf-tools/SKILL.md":
        "---\nname: pdf-tools\ndescription: Extract PDF text.\n---\nRead the PDF.\n",
    }),
    "ext-only": createTarGz({
      "package.json": JSON.stringify({
        name: "ext-only",
        version: "1.0.0",
        pi: { extensions: ["./extensions/index.ts"] },
      }),
      "extensions/index.ts": `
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
      `,
    }),
  };
  return {
    async searchCatalog(query) {
      return filterCatalog(
        [
          catalogItem("pdf-pack", ["pi-package", "skill"]),
          catalogItem("ext-only", ["pi-package", "extension"]),
          catalogItem("theme-ext", ["pi-package", "theme"]),
        ],
        query,
      );
    },
    async listPiPackages() {
      return [
        catalogItem("pdf-pack", ["pi-package", "skill"]),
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
            : name === "theme-ext"
              ? ["pi-package", "theme"]
              : ["pi-package", "skill"],
        description: name,
        author: "ada",
        updatedAt: "2026-12-01T00:00:00.000Z",
        ...(name === "theme-ext"
          ? { pi: { extensions: ["./extensions/index.ts"] } }
          : {}),
      };
    },
    async downloadTarball(meta) {
      const archive = archives[meta.tarball.replace("memory://", "")];
      if (!archive) {
        throw new Error("missing archive");
      }
      return archive;
    },
  };
}

describe("package routes", () => {
  let dir = "";
  let app: Awaited<ReturnType<typeof createApp>> | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("lists the catalog, installs skills, and rejects extension-only packages", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-packages-"));
    const runtime = createFauxAppModels();
    app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      workspaceRoot: dir,
      piModels: runtime.models,
      ...piTestPaths(dir),
      packageRegistry: fakeRegistry(),
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });
    await app.ready();

    const catalog = await app.inject({ method: "GET", url: "/packages/catalog" });
    expect(catalog.statusCode).toBe(200);
    const listed = catalog.json() as ListCatalogResponse;
    expect(listed.items.map((item) => item.name)).toEqual([
      "pdf-pack",
      "ext-only",
      "theme-ext",
    ]);
    expect(listed.items[1]?.installable).toBe(true);

    const installable = await app.inject({
      method: "GET",
      url: "/packages/catalog?installable=1",
    });
    expect(installable.statusCode).toBe(200);
    expect(
      (installable.json() as ListCatalogResponse).items.map((item) => item.name),
    ).toEqual(["pdf-pack", "ext-only"]);

    const detail = await app.inject({
      method: "GET",
      url: "/packages/detail?name=theme-ext",
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      name: "theme-ext",
      types: ["extension"],
      installable: true,
    });

    const installed = await app.inject({
      method: "POST",
      url: "/packages/install",
      payload: { name: "pdf-pack" },
    });
    expect(installed.statusCode).toBe(200);

    const updated = await app.inject({
      method: "POST",
      url: "/packages/update",
      payload: { name: "pdf-pack" },
    });
    expect(updated.statusCode).toBe(200);

    const installedExt = await app.inject({
      method: "POST",
      url: "/packages/install",
      payload: { name: "ext-only" },
    });
    expect(installedExt.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/commands" })).json()).toMatchObject({
      commands: [{ name: "hello" }],
    });
    const ran = await app.inject({
      method: "POST",
      url: "/packages/commands",
      payload: { name: "hello", args: "Ada" },
    });
    expect(ran.statusCode).toBe(200);
    expect(ran.json().notices.join(" ")).toContain("Hello Ada");

    const skills = await app.inject({ method: "GET", url: "/skills" });
    expect(skills.json()).toMatchObject({
      skills: [{ name: "pdf-tools" }],
    });

    const disabled = await app.inject({
      method: "POST",
      url: "/packages/disable",
      payload: { name: "pdf-pack" },
    });
    expect(disabled.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/skills" })).json()).toEqual({
      skills: [],
    });

    await app.inject({
      method: "POST",
      url: "/packages/enable",
      payload: { name: "pdf-pack" },
    });
    const removed = await app.inject({
      method: "POST",
      url: "/packages/uninstall",
      payload: { name: "pdf-pack" },
    });
    expect(removed.statusCode).toBe(200);
  });
});
