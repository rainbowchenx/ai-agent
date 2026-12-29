import { createHash } from "node:crypto";
import type { CatalogPackage } from "@agent2026/shared";
import { mapNpmSearchObject } from "./catalog.js";
import { MAX_TARBALL_BYTES } from "./tarball.js";

export type PackumentVersion = {
  version: string;
  tarball: string;
  integrity?: string;
  shasum?: string;
};

export type PackageRegistry = {
  searchPiPackages: () => Promise<CatalogPackage[]>;
  getLatest: (name: string) => Promise<PackumentVersion>;
  downloadTarball: (meta: PackumentVersion) => Promise<Buffer>;
};

export function createNpmRegistry(
  fetchImpl: typeof fetch = fetch,
): PackageRegistry {
  return {
    async searchPiPackages() {
      const packages: CatalogPackage[] = [];
      let from = 0;
      let total = Number.POSITIVE_INFINITY;
      while (from < total) {
        const url = `https://registry.npmjs.org/-/v1/search?text=keywords:pi-package&size=250&from=${from}`;
        const response = await fetchImpl(url);
        if (!response.ok) {
          throw new Error(`npm search failed: ${response.status}`);
        }
        const body = (await response.json()) as {
          objects?: Array<{
            package?: Parameters<typeof mapNpmSearchObject>[0]["package"];
            downloads?: { monthly?: number };
            updated?: string;
          }>;
          total?: number;
        };
        total = body.total ?? 0;
        const objects = body.objects ?? [];
        for (const object of objects) {
          const mapped = mapNpmSearchObject(object);
          if (mapped) {
            packages.push(mapped);
          }
        }
        if (objects.length === 0) {
          break;
        }
        from += objects.length;
      }
      return packages;
    },

    async getLatest(name: string) {
      const encoded = name.startsWith("@")
        ? `@${encodeURIComponent(name.slice(1))}`
        : encodeURIComponent(name);
      const response = await fetchImpl(`https://registry.npmjs.org/${encoded}`);
      if (!response.ok) {
        throw new Error(`npm packument failed: ${response.status}`);
      }
      const body = (await response.json()) as {
        "dist-tags"?: { latest?: string };
        versions?: Record<
          string,
          { dist?: { tarball?: string; integrity?: string; shasum?: string } }
        >;
      };
      const version = body["dist-tags"]?.latest;
      const dist = version ? body.versions?.[version]?.dist : undefined;
      if (!version || !dist?.tarball) {
        throw new Error(`npm packument missing latest tarball for ${name}`);
      }
      return {
        version,
        tarball: dist.tarball,
        ...(dist.integrity ? { integrity: dist.integrity } : {}),
        ...(dist.shasum ? { shasum: dist.shasum } : {}),
      };
    },

    async downloadTarball(meta: PackumentVersion) {
      const response = await fetchImpl(meta.tarball);
      if (!response.ok) {
        throw new Error(`npm tarball failed: ${response.status}`);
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
