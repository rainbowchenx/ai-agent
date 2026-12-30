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
