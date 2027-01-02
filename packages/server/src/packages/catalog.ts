import type {
  CatalogPackage,
  InstalledPackage,
  PackageResourceType,
} from "@agent2026/shared";

const INSTALL_BLOCK_REASON = "主题包目前不能安装";

export const CATALOG_PAGE_SIZE = 50;
export const NPM_SEARCH_PAGE_SIZE = 250;
export const NPM_SEARCH_TEXT_MAX = 64;
export const CATALOG_TTL_MS = 10 * 60 * 1000;

export type CatalogCacheFile = {
  fetchedAt: string;
  packages: CatalogPackage[];
};

export function typesFromKeywords(
  keywords: string[] | undefined,
): PackageResourceType[] {
  const kw = (keywords ?? []).map((item) => item.toLowerCase());
  const types: PackageResourceType[] = [];
  if (kw.some((item) => item === "extension" || item === "pi-extension" || item === "extensions")) {
    types.push("extension");
  }
  if (kw.some((item) => item === "skill" || item === "pi-skill" || item === "skills")) {
    types.push("skill");
  }
  if (kw.some((item) => item === "theme" || item === "pi-theme" || item === "themes")) {
    types.push("theme");
  }
  if (kw.some((item) => item === "prompt" || item === "pi-prompt" || item === "prompts")) {
    types.push("prompt");
  }
  return types;
}

function hasDeclaredResource(value: unknown): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  return (
    Array.isArray(value) &&
    value.some((item) => String(item).trim().length > 0)
  );
}

export function typesFromPiManifest(pi: unknown): PackageResourceType[] {
  if (!pi || typeof pi !== "object") {
    return [];
  }
  const manifest = pi as {
    skills?: unknown;
    prompts?: unknown;
    extensions?: unknown;
    themes?: unknown;
  };
  const types: PackageResourceType[] = [];
  if (hasDeclaredResource(manifest.extensions)) {
    types.push("extension");
  }
  if (hasDeclaredResource(manifest.skills)) {
    types.push("skill");
  }
  if (hasDeclaredResource(manifest.themes)) {
    types.push("theme");
  }
  if (hasDeclaredResource(manifest.prompts)) {
    types.push("prompt");
  }
  return types;
}

export function resolveCatalogTypes(input: {
  keywords?: string[];
  pi?: unknown;
}): PackageResourceType[] {
  const fromPi = typesFromPiManifest(input.pi);
  return fromPi.length > 0 ? fromPi : typesFromKeywords(input.keywords);
}

export function catalogInstallability(types: PackageResourceType[]): {
  installable: boolean;
  installBlockReason?: string;
} {
  if (
    types.length === 0 ||
    types.includes("skill") ||
    types.includes("prompt") ||
    types.includes("extension")
  ) {
    return { installable: true };
  }
  return { installable: false, installBlockReason: INSTALL_BLOCK_REASON };
}

export type NpmSearchPackage = {
  name?: string;
  version?: string;
  description?: string;
  keywords?: string[];
  date?: string;
  publisher?: { username?: string };
  maintainers?: Array<{ username?: string }>;
  links?: { npm?: string; homepage?: string };
};

export function mapNpmSearchObject(input: {
  package?: NpmSearchPackage;
  downloads?: { monthly?: number };
  updated?: string;
}): CatalogPackage | null {
  const pkg = input.package;
  if (!pkg?.name || !pkg.version) {
    return null;
  }
  const types = typesFromKeywords(pkg.keywords);
  const install = catalogInstallability(types);
  return {
    name: pkg.name,
    version: pkg.version,
    description: plainCatalogText(pkg.description ?? ""),
    author:
      pkg.publisher?.username ??
      pkg.maintainers?.[0]?.username ??
      "",
    downloadsMonthly: input.downloads?.monthly ?? 0,
    updatedAt: input.updated ?? pkg.date ?? "",
    types,
    installable: install.installable,
    ...(install.installBlockReason
      ? { installBlockReason: install.installBlockReason }
      : {}),
    ...(pkg.links?.npm ? { npmUrl: pkg.links.npm } : {}),
    ...(pkg.links?.homepage ? { homepage: pkg.links.homepage } : {}),
  };
}

export function attachInstalled(
  item: CatalogPackage,
  installed: InstalledPackage[],
): CatalogPackage {
  const match = installed.find((entry) => entry.name === item.name);
  if (!match) {
    const { installed: _ignored, ...rest } = item;
    return rest;
  }
  return {
    ...item,
    installed: { version: match.version, enabled: match.enabled },
  };
}

export function npmCatalogSearchText(query: {
  q?: string;
  type?: string;
}): string {
  const parts = ["keywords:pi-package"];
  if (
    query.type === "skill" ||
    query.type === "prompt" ||
    query.type === "extension" ||
    query.type === "theme"
  ) {
    parts.push(`keywords:${query.type}`);
  }
  const base = parts.join(" ");
  const needle = query.q?.trim();
  if (!needle) {
    return base;
  }
  const withNeedle = `${base} ${needle}`;
  if (withNeedle.length <= NPM_SEARCH_TEXT_MAX) {
    return withNeedle;
  }
  const remain = NPM_SEARCH_TEXT_MAX - base.length - 1;
  if (remain >= 2) {
    return `${base} ${needle.slice(0, remain)}`;
  }
  return base;
}

export function plainCatalogText(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function presentCatalogPackage(item: CatalogPackage): CatalogPackage {
  const description = plainCatalogText(item.description);
  const install = catalogInstallability(item.types);
  const next: CatalogPackage = {
    ...item,
    description,
    installable: install.installable,
  };
  if (install.installBlockReason) {
    next.installBlockReason = install.installBlockReason;
  } else {
    delete next.installBlockReason;
  }
  return next;
}

export function uniqueCatalogPackages(
  packages: CatalogPackage[],
): CatalogPackage[] {
  const seen = new Set<string>();
  const unique: CatalogPackage[] = [];
  for (const item of packages) {
    if (seen.has(item.name)) {
      continue;
    }
    seen.add(item.name);
    unique.push(item);
  }
  return unique;
}

export function filterCatalog(
  packages: CatalogPackage[],
  query: { q?: string; type?: string; page?: number; installable?: boolean },
): {
  items: CatalogPackage[];
  total: number;
  page: number;
  pageSize: number;
} {
  const needle = query.q?.trim().toLowerCase() ?? "";
  const type = query.type;
  const filtered = packages.filter((item) => {
    if (query.installable && !item.installable) {
      return false;
    }
    if (
      type === "skill" ||
      type === "prompt" ||
      type === "extension" ||
      type === "theme"
    ) {
      if (!item.types.includes(type)) {
        return false;
      }
    }
    if (!needle) {
      return true;
    }
    return (
      item.name.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle) ||
      item.author.toLowerCase().includes(needle)
    );
  });
  const page = Math.max(1, query.page ?? 1);
  const start = (page - 1) * CATALOG_PAGE_SIZE;
  return {
    items: filtered.slice(start, start + CATALOG_PAGE_SIZE),
    total: filtered.length,
    page,
    pageSize: CATALOG_PAGE_SIZE,
  };
}
