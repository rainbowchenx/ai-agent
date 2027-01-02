import { createHash } from "node:crypto";
import type { CatalogPackage } from "@agent2026/shared";
import {
  CATALOG_PAGE_SIZE,
  NPM_SEARCH_PAGE_SIZE,
  filterCatalog,
  mapNpmSearchObject,
  npmCatalogSearchText,
} from "./catalog.js";
import { MAX_TARBALL_BYTES } from "./tarball.js";

export type PackumentVersion = {
  version: string;
  tarball: string;
  integrity?: string;
  shasum?: string;
  keywords: string[];
  description: string;
  author: string;
  updatedAt: string;
};

export type CatalogSearchQuery = {
  q?: string;
  type?: string;
  page?: number;
};

export type CatalogSearchResult = {
  items: CatalogPackage[];
  total: number;
};

export type PackageRegistry = {
  searchCatalog: (query: CatalogSearchQuery) => Promise<CatalogSearchResult>;
  listPiPackages?: () => Promise<CatalogPackage[]>;
  getLatest: (name: string) => Promise<PackumentVersion>;
  downloadTarball: (meta: PackumentVersion) => Promise<Buffer>;
};

export function createNpmRegistry(
  fetchImpl: typeof fetch = fetch,
): PackageRegistry {
  return {
    async searchCatalog(query) {
      const page = Math.max(1, query.page ?? 1);
      const needle = query.q?.trim();
      const size = needle ? NPM_SEARCH_PAGE_SIZE : CATALOG_PAGE_SIZE;
      const from = needle ? 0 : (page - 1) * CATALOG_PAGE_SIZE;
      const body = await fetchSearchPage(fetchImpl, {
        text: npmCatalogSearchText(query),
        size,
        from,
      });
      const items = mapSearchObjects(body.objects);
      if (needle) {
        const filtered = filterCatalog(items, {
          q: needle,
          type: query.type,
          page,
        });
        return { items: filtered.items, total: filtered.total };
      }
      return { items, total: body.total ?? items.length };
    },

    async listPiPackages() {
      const packages: CatalogPackage[] = [];
      let from = 0;
      let total = Number.POSITIVE_INFINITY;
      while (from < total) {
        const body = await fetchSearchPage(fetchImpl, {
          text: "keywords:pi-package",
          size: NPM_SEARCH_PAGE_SIZE,
          from,
        });
        total = body.total ?? 0;
        const pageItems = mapSearchObjects(body.objects);
        packages.push(...pageItems);
        if ((body.objects ?? []).length === 0) {
          break;
        }
        from += (body.objects ?? []).length;
        if (from < total) {
          await sleep(250);
        }
      }
      return packages;
    },

    async getLatest(name: string) {
      const encoded = name.startsWith("@")
        ? `@${encodeURIComponent(name.slice(1))}`
        : encodeURIComponent(name);
      const response = await fetchWithRetry(
        fetchImpl,
        `https://registry.npmjs.org/${encoded}`,
      );
      if (!response.ok) {
        throw npmHttpError("npm packument failed", response.status);
      }
      const body = (await response.json()) as {
        "dist-tags"?: { latest?: string };
        keywords?: string[];
        description?: string;
        versions?: Record<
          string,
          {
            keywords?: string[];
            description?: string;
            dist?: { tarball?: string; integrity?: string; shasum?: string };
          }
        >;
      };
      const version = body["dist-tags"]?.latest;
      const latest = version ? body.versions?.[version] : undefined;
      const dist = latest?.dist;
      if (!version || !dist?.tarball) {
        throw new Error(`npm packument missing latest tarball for ${name}`);
      }
      return {
        version,
        tarball: dist.tarball,
        keywords: latest.keywords ?? body.keywords ?? [],
        description: latest.description ?? body.description ?? "",
        author: "",
        updatedAt: "",
        ...(dist.integrity ? { integrity: dist.integrity } : {}),
        ...(dist.shasum ? { shasum: dist.shasum } : {}),
      };
    },

    async downloadTarball(meta: PackumentVersion) {
      const response = await fetchWithRetry(fetchImpl, meta.tarball);
      if (!response.ok) {
        throw npmHttpError("npm tarball failed", response.status);
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength > MAX_TARBALL_BYTES) {
        throw new Error("tarball exceeds 20 MiB");
      }
      verifyTarball(buffer, meta);
      return buffer;
    },
  };
}

type NpmSearchBody = {
  objects?: Array<{
    package?: Parameters<typeof mapNpmSearchObject>[0]["package"];
    downloads?: { monthly?: number };
    updated?: string;
  }>;
  total?: number;
};

async function fetchSearchPage(
  fetchImpl: typeof fetch,
  query: { text: string; size: number; from: number },
): Promise<NpmSearchBody> {
  const text = encodeURIComponent(query.text);
  const url = `https://registry.npmjs.org/-/v1/search?text=${text}&size=${query.size}&from=${query.from}`;
  const response = await fetchWithRetry(fetchImpl, url);
  if (!response.ok) {
    throw npmHttpError("npm search failed", response.status);
  }
  return (await response.json()) as NpmSearchBody;
}

function mapSearchObjects(
  objects: NpmSearchBody["objects"],
): CatalogPackage[] {
  const items: CatalogPackage[] = [];
  for (const object of objects ?? []) {
    const mapped = mapNpmSearchObject(object);
    if (mapped) {
      items.push(mapped);
    }
  }
  return items;
}

export async function fetchWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  attempts = 4,
): Promise<Response> {
  let last: Response | undefined;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await fetchImpl(url);
    if (response.status !== 429 && response.status < 500) {
      return response;
    }
    last = response;
    const retryAfter = Number(response.headers.get("retry-after"));
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
      ? retryAfter * 1000
      : 400 * 2 ** attempt;
    await sleep(waitMs);
  }
  return last ?? fetchImpl(url);
}

function npmHttpError(prefix: string, status: number): Error {
  if (status === 429) {
    return Object.assign(new Error("npm 目录暂时限流，请稍后重试"), {
      statusCode: 503,
    });
  }
  return new Error(`${prefix}: ${status}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function verifyTarball(buffer: Buffer, meta: PackumentVersion): void {
  if (meta.integrity?.startsWith("sha512-")) {
    const expected = meta.integrity.slice("sha512-".length);
    const actual = createHash("sha512").update(buffer).digest("base64");
    if (actual !== expected) {
      throw new Error("tarball integrity mismatch");
    }
    return;
  }
  if (meta.shasum) {
    const actual = createHash("sha1").update(buffer).digest("hex");
    if (actual !== meta.shasum) {
      throw new Error("tarball shasum mismatch");
    }
  }
}
