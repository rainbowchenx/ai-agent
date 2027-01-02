import { describe, expect, it } from "vitest";
import {
  catalogInstallability,
  filterCatalog,
  mapNpmSearchObject,
  npmCatalogSearchText,
  presentCatalogPackage,
  resolveCatalogTypes,
  typesFromKeywords,
  uniqueCatalogPackages,
} from "./catalog.js";
import { isValidNpmPackageName } from "./npm-name.js";

describe("package catalog mapping", () => {
  it("reads pi.dev keyword types and installability", () => {
    expect(typesFromKeywords(["pi-package", "skill"])).toEqual(["skill"]);
    expect(typesFromKeywords(["pi-extension", "pi-theme"])).toEqual([
      "extension",
      "theme",
    ]);
    expect(catalogInstallability(["skill"])).toEqual({ installable: true });
    expect(catalogInstallability([])).toEqual({ installable: true });
    expect(catalogInstallability(["extension"])).toEqual({ installable: true });
    expect(catalogInstallability(["theme"])).toEqual({
      installable: false,
      installBlockReason: "主题包目前不能安装",
    });
    expect(catalogInstallability(["extension", "theme"])).toEqual({
      installable: true,
    });
  });

  it("prefers pi manifest types over keywords", () => {
    expect(
      resolveCatalogTypes({
        keywords: ["pi-package", "theme"],
        pi: { extensions: ["./index.ts"] },
      }),
    ).toEqual(["extension"]);
    expect(
      resolveCatalogTypes({
        keywords: ["pi-package", "prompt"],
        pi: { skills: ["./skills"] },
      }),
    ).toEqual(["skill"]);
    expect(
      resolveCatalogTypes({
        keywords: ["pi-package", "skill"],
      }),
    ).toEqual(["skill"]);
  });

  it("maps npm search objects and filters by query", () => {
    const mapped = mapNpmSearchObject({
      downloads: { monthly: 12 },
      package: {
        name: "pdf-tools",
        version: "1.2.3",
        description: "Read PDFs",
        keywords: ["pi-package", "skill"],
        publisher: { username: "ada" },
        date: "2026-12-01T00:00:00.000Z",
        links: {
          npm: "https://www.npmjs.com/package/pdf-tools",
          homepage: "https://example.test/pdf-tools",
        },
      },
    });
    expect(mapped).toMatchObject({
      name: "pdf-tools",
      author: "ada",
      downloadsMonthly: 12,
      types: ["skill"],
      installable: true,
      npmUrl: "https://www.npmjs.com/package/pdf-tools",
      homepage: "https://example.test/pdf-tools",
    });
    const page = filterCatalog(mapped ? [mapped] : [], { q: "pdf", page: 1 });
    expect(page.total).toBe(1);
    expect(page.items[0]?.name).toBe("pdf-tools");
  });

  it("keeps only installable packages and strips description markup", () => {
    const skill = mapNpmSearchObject({
      package: {
        name: "pdf-tools",
        version: "1.0.0",
        description: "<p>Read <b>PDFs</b> &amp; notes</p>",
        keywords: ["pi-package", "skill"],
      },
    });
    const extension = mapNpmSearchObject({
      package: {
        name: "ext-only",
        version: "1.0.0",
        description: "Extension only",
        keywords: ["pi-package", "extension"],
      },
    });
    const theme = mapNpmSearchObject({
      package: {
        name: "theme-only",
        version: "1.0.0",
        description: "Theme only",
        keywords: ["pi-package", "theme"],
      },
    });
    expect(skill?.description).toBe("Read PDFs & notes");
    const page = filterCatalog(
      [skill, extension, theme].filter((item) => item !== null),
      { installable: true, page: 1 },
    );
    expect(page.items.map((item) => item.name)).toEqual(["pdf-tools", "ext-only"]);
    expect(page.total).toBe(2);
  });

  it("recomputes installability for catalog entries cached under the old rule", () => {
    const cached = presentCatalogPackage({
      name: "ext-only",
      version: "1.0.0",
      description: "Extension only",
      author: "ada",
      downloadsMonthly: 1,
      updatedAt: "2026-12-01T00:00:00.000Z",
      types: ["extension"],
      installable: false,
      installBlockReason: "本轮只安装含 skill 或 prompt 的包",
    });
    expect(cached.installable).toBe(true);
    expect(cached.installBlockReason).toBeUndefined();
  });

  it("keeps the first copy when the catalog repeats a package name", () => {
    const first = mapNpmSearchObject({
      package: {
        name: "pdf-tools",
        version: "1.0.0",
        description: "First",
        keywords: ["pi-package", "skill"],
      },
    });
    const again = mapNpmSearchObject({
      package: {
        name: "pdf-tools",
        version: "2.0.0",
        description: "Second",
        keywords: ["pi-package", "skill"],
      },
    });
    const unique = uniqueCatalogPackages(
      [first, again].filter((item) => item !== null),
    );
    expect(unique.map((item) => item.version)).toEqual(["1.0.0"]);
  });

  it("builds npm search text for query and type", () => {
    expect(npmCatalogSearchText({})).toBe("keywords:pi-package");
    expect(npmCatalogSearchText({ q: "pdf", type: "skill" })).toBe(
      "keywords:pi-package keywords:skill pdf",
    );
    expect(
      npmCatalogSearchText({
        q: "this-query-is-intentionally-very-long-to-exceed-npm-limit",
        type: "extension",
      }).length,
    ).toBeLessThanOrEqual(64);
  });

  it("accepts scoped npm names and rejects invalid ones", () => {
    expect(isValidNpmPackageName("@scope/pdf-tools")).toBe(true);
    expect(isValidNpmPackageName("pdf-tools")).toBe(true);
    expect(isValidNpmPackageName("../escape")).toBe(false);
    expect(isValidNpmPackageName("PDF")).toBe(false);
  });
});
