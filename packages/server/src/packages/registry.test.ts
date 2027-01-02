import { describe, expect, it } from "vitest";
import { createNpmRegistry, fetchWithRetry } from "./registry.js";

describe("fetchWithRetry", () => {
  it("retries npm 429 responses before succeeding", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("slow down", {
          status: 429,
          headers: { "retry-after": "0" },
        });
      }
      return new Response("{}", { status: 200 });
    };

    const response = await fetchWithRetry(fetchImpl, "https://example.test/search");
    expect(response.status).toBe(200);
    expect(calls).toBe(2);
  });
});

describe("createNpmRegistry searchCatalog", () => {
  it("filters npm ranked results by package name, description, or author", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      expect(url).toContain("size=250");
      expect(url).toContain("from=0");
      return new Response(
        JSON.stringify({
          total: 16172,
          objects: [
            {
              package: {
                name: "pi-markdown-preview",
                version: "1.0.0",
                description: "Preview markdown",
                keywords: ["pi-package", "skill"],
                publisher: { username: "ada" },
              },
            },
            {
              package: {
                name: "pi-word-pdf",
                version: "1.2.0",
                description: "Read PDF files",
                keywords: ["pi-package", "skill"],
                publisher: { username: "bob" },
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const result = await createNpmRegistry(fetchImpl).searchCatalog({
      q: "pdf",
      page: 1,
    });
    expect(result.total).toBe(1);
    expect(result.items.map((item) => item.name)).toEqual(["pi-word-pdf"]);
  });
});

describe("createNpmRegistry listPiPackages", () => {
  it("paginates npm search until total is exhausted", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const from = Number(url.searchParams.get("from") ?? "0");
      const name = from === 0 ? "pkg-a" : "pkg-b";
      return new Response(
        JSON.stringify({
          total: 2,
          objects: [
            {
              package: {
                name,
                version: "1.0.0",
                description: name,
                keywords: ["pi-package", "pi-skill"],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const packages = await createNpmRegistry(fetchImpl).listPiPackages?.();
    expect(packages?.map((item) => item.name)).toEqual(["pkg-a", "pkg-b"]);
    expect(packages?.[0]?.types).toEqual(["skill"]);
  });

  it("stops npm offset wraparound and recovers packages by maintainer", async () => {
    const requestedFrom: number[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const text = url.searchParams.get("text") ?? "";
      const from = Number(url.searchParams.get("from") ?? "0");
      requestedFrom.push(from);
      if (text.includes("maintainer:ada")) {
        return new Response(
          JSON.stringify({
            total: 1,
            objects: [
              {
                package: {
                  name: "pkg-hidden",
                  version: "1.0.0",
                  description: "hidden",
                  keywords: ["pi-package", "skill"],
                  maintainers: [{ username: "ada" }],
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      const objects = Array.from({ length: 250 }, (_, index) => ({
        package: {
          name: from > 5000 ? "pkg-0" : `pkg-${from + index}`,
          version: "1.0.0",
          description: "pkg",
          keywords: ["pi-package", "skill"],
          publisher: { username: "ada" },
          maintainers: [{ username: "ada" }],
        },
      }));
      return new Response(JSON.stringify({ total: 9000, objects }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const packages = await createNpmRegistry(fetchImpl).listPiPackages?.();
    const names = packages?.map((item) => item.name) ?? [];
    expect(requestedFrom.every((from) => from <= 5000)).toBe(true);
    expect(names).toContain("pkg-hidden");
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((name) => name.startsWith("pkg-")).length).toBe(5251);
  }, 20000);

  it("keeps the base catalog when a maintainer lookup fails", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const text = url.searchParams.get("text") ?? "";
      if (text.includes("maintainer:")) {
        return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      }
      return new Response(
        JSON.stringify({
          total: 1,
          objects: [
            {
              package: {
                name: "pkg-a",
                version: "1.0.0",
                description: "pkg",
                keywords: ["pi-package", "skill"],
                maintainers: [{ username: "ada" }],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const packages = await createNpmRegistry(fetchImpl).listPiPackages?.();
    expect(packages?.map((item) => item.name)).toEqual(["pkg-a"]);
  }, 15000);
});

describe("createNpmRegistry getLatest", () => {
  it("returns the latest version pi manifest", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          "dist-tags": { latest: "1.0.0" },
          versions: {
            "1.0.0": {
              keywords: ["pi-package", "theme"],
              description: "theme pack",
              pi: { extensions: ["./index.ts"], themes: ["./themes"] },
              dist: { tarball: "https://example.test/theme-ext.tgz" },
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const latest = await createNpmRegistry(fetchImpl).getLatest("theme-ext");
    expect(latest.pi).toEqual({
      extensions: ["./index.ts"],
      themes: ["./themes"],
    });
  });
});
