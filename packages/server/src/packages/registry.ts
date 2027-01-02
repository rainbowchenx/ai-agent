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
  pi?: unknown;
};

export type CatalogSearchQuery = {
  q?: string;
  type?: string;
  page?: number;
  installable?: boolean;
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
      const localFilter = Boolean(needle || query.installable);
      const size = localFilter ? NPM_SEARCH_PAGE_SIZE : CATALOG_PAGE_SIZE;
      const from = localFilter ? 0 : (page - 1) * CATALOG_PAGE_SIZE;
      const body = await fetchSearchPage(fetchImpl, {
        text: npmCatalogSearchText(query),
        size,
        from,
      });
      const items = mapSearchObjects(body.objects);
      if (localFilter) {
        const filtered = filterCatalog(items, {
          q: needle,
          type: query.type,
          page,
          installable: query.installable,
        });
        return { items: filtered.items, total: filtered.total };
      }
      return { items, total: body.total ?? items.length };
    },

    async listPiPackages() {
      const packages = new Map<string, CatalogPackage>();
      const maintainers = new Set<string>();
      await collectSearch("keywords:pi-package", fetchImpl, packages, maintainers);
      const pending = [...maintainers];
      const seenMaintainers = new Set<string>();
      while (pending.length > 0) {
        const maintainer = pending.shift();
        if (!maintainer || seenMaintainers.has(maintainer)) {
          continue;
        }
        seenMaintainers.add(maintainer);
        const before = maintainers.size;
        try {
          await sleep(300);
          await collectSearch(
            `keywords:pi-package maintainer:${maintainer}`,
            fetchImpl,
            packages,
            maintainers,
          );
        } catch {
          continue;
        }
        if (maintainers.size > before) {
          for (const name of maintainers) {
            if (!seenMaintainers.has(name)) {
              pending.push(name);
            }
          }
        }
      }
      return [...packages.values()];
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
            pi?: unknown;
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
        ...(latest.pi !== undefined ? { pi: latest.pi } : {}),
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

const NPM_SEARCH_FROM_MAX = 5000;

async function collectSearch(
  text: string,
  fetchImpl: typeof fetch,
  packages: Map<string, CatalogPackage>,
  maintainers: Set<string>,
): Promise<void> {
  let from = 0;
  let total = Number.POSITIVE_INFINITY;
  let firstName = "";
  while (from <= NPM_SEARCH_FROM_MAX && from < total) {
    const body = await fetchSearchPage(fetchImpl, {
      text,
      size: NPM_SEARCH_PAGE_SIZE,
      from,
    });
    total = body.total ?? 0;
    const objects = body.objects ?? [];
    if (objects.length === 0) {
      break;
    }
    const pageFirst = objects[0]?.package?.name ?? "";
    if (from > 0 && firstName && pageFirst === firstName) {
      break;
    }
    if (from === 0) {
      firstName = pageFirst;
    }
    for (const object of objects) {
      const mapped = mapNpmSearchObject(object);
      if (mapped && !packages.has(mapped.name)) {
        packages.set(mapped.name, mapped);
      }
      for (const maintainer of object.package?.maintainers ?? []) {
        if (maintainer.username) {
          maintainers.add(maintainer.username);
        }
      }
      if (object.package?.publisher?.username) {
        maintainers.add(object.package.publisher.username);
      }
    }
    from += objects.length;
    if (from <= NPM_SEARCH_FROM_MAX && from < total) {
      await sleep(250);
    }
  }
}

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
