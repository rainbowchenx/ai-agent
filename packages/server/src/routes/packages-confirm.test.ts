import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CatalogPackage } from "@agent2026/shared";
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
    description: name,
    author: "ada",
    downloadsMonthly: 1,
    updatedAt: "2026-12-01T00:00:00.000Z",
    types,
    installable: install.installable,
  };
}

function fakeRegistry(): PackageRegistry {
  const archive = createTarGz({
    "package.json": JSON.stringify({
      name: "confirm-ext",
      version: "1.0.0",
      pi: { extensions: ["./index.ts"] },
    }),
    "index.ts": `
      export default function (pi) {
        pi.registerCommand("ask", {
          description: "Ask before continuing",
          handler: async (_args, ctx) => {
            const ok = await ctx.ui.confirm("继续？", "要继续吗");
            ctx.ui.notify(ok ? "yes" : "no");
          },
        });
      }
    `,
  });
  return {
    async searchCatalog(query) {
      return filterCatalog([catalogItem("confirm-ext", ["pi-package", "extension"])], query);
    },
    async getLatest() {
      return {
        version: "1.0.0",
        tarball: "memory://confirm-ext",
        keywords: ["pi-package", "extension"],
        description: "confirm-ext",
        author: "ada",
        updatedAt: "2026-12-01T00:00:00.000Z",
        pi: { extensions: ["./index.ts"] },
      };
    },
    async downloadTarball() {
      return archive;
    },
  };
}

describe("package command confirms", () => {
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

  it("waits for a confirm answer while a command is running", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-confirm-"));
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

    const installed = await app.inject({
      method: "POST",
      url: "/packages/install",
      payload: { name: "confirm-ext" },
    });
    expect(installed.statusCode).toBe(200);

    const denied = await app.inject({
      method: "POST",
      url: "/packages/commands",
      payload: { name: "ask", args: "" },
    });
    expect(denied.statusCode).toBe(200);
    expect(denied.json().notices.join(" ")).toContain("no");

    const created = await app.inject({ method: "POST", url: "/sessions" });
    expect(created.statusCode).toBe(200);
    const sessionId = (created.json() as { id: string }).id;

    const running = app.inject({
      method: "POST",
      url: "/packages/commands",
      payload: { name: "ask", args: "", sessionId },
    });

    let requestId = "";
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const listed = await app.inject({
        method: "GET",
        url: `/packages/confirms?sessionId=${sessionId}`,
      });
      expect(listed.statusCode).toBe(200);
      const confirms = listed.json().confirms as Array<{ requestId: string }>;
      if (confirms[0]?.requestId) {
        requestId = confirms[0].requestId;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(requestId).toBeTruthy();

    const answered = await app.inject({
      method: "POST",
      url: "/packages/confirms",
      payload: { requestId, allow: true },
    });
    expect(answered.statusCode).toBe(200);

    const finished = await running;
    expect(finished.statusCode).toBe(200);
    expect(finished.json().notices.join(" ")).toContain("yes");
  });
});
