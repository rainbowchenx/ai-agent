import { describe, expect, it } from "vitest";
import {
  catalogInstallability,
  filterCatalog,
  mapNpmSearchObject,
  npmCatalogSearchText,
  typesFromKeywords,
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
    expect(catalogInstallability(["extension"])).toEqual({
      installable: false,
      installBlockReason: "本轮只安装含 skill 或 prompt 的包",
    });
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
