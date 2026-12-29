import {
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type {
  CatalogPackage,
  InstalledPackage,
  InstalledPrompt,
  InstalledSkill,
  ListCatalogResponse,
} from "@agent2026/shared";
import {
  CATALOG_TTL_MS,
  attachInstalled,
  filterCatalog,
  type CatalogCacheFile,
} from "./catalog.js";
import {
  discoverPackageResources,
  type DiscoveredPrompt,
  type DiscoveredSkill,
} from "./discover.js";
import { encodePackageDirName, isValidNpmPackageName } from "./npm-name.js";
import type { PackageRegistry } from "./registry.js";
import { extractNpmTarball } from "./tarball.js";

type LedgerFile = {
  packages: InstalledPackage[];
};

export type EnabledSkill = DiscoveredSkill;
export type EnabledPrompt = DiscoveredPrompt;

export class PackageStore {
  private catalog: CatalogCacheFile | null = null;
  private ledger: InstalledPackage[] = [];
  private skills = new Map<string, EnabledSkill>();
  private prompts = new Map<string, EnabledPrompt>();

  constructor(
    private readonly rootDir: string,
    private readonly registry: PackageRegistry,
  ) {}

  async load(): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
    this.catalog = await readJson<CatalogCacheFile>(this.catalogPath());
    const ledger = await readJson<LedgerFile>(this.ledgerPath());
    this.ledger = ledger?.packages ?? [];
    await this.rebuildIndexes();
  }

  listInstalled(): InstalledPackage[] {
    return this.ledger.map((entry) => ({ ...entry }));
  }

  listEnabledSkills(): InstalledSkill[] {
    return [...this.skills.values()].map(toPublicSkill);
  }

  listEnabledPrompts(): InstalledPrompt[] {
    return [...this.prompts.values()].map(toPublicPrompt);
  }

  getEnabledSkill(name: string): EnabledSkill | undefined {
    return this.skills.get(name);
  }

  getEnabledPrompt(name: string): EnabledPrompt | undefined {
    return this.prompts.get(name);
  }

  async getCatalog(query: {
    q?: string;
    type?: string;
    page?: number;
  }): Promise<ListCatalogResponse> {
    const { cache, stale } = await this.ensureCatalog();
    const attached = cache.packages.map((item) =>
      attachInstalled(item, this.ledger),
    );
    const page = filterCatalog(attached, query);
    return {
      ...page,
      fetchedAt: cache.fetchedAt,
      ...(stale ? { stale: true } : {}),
    };
  }

  async install(name: string): Promise<InstalledPackage> {
    if (!isValidNpmPackageName(name)) {
      throw Object.assign(new Error("包名不合法"), { statusCode: 400 });
    }
    if (this.ledger.some((entry) => entry.name === name)) {
      throw Object.assign(new Error("该包已安装，请先卸载再装"), {
        statusCode: 409,
      });
    }
    const catalog = await this.requireCatalogPackage(name);
    if (!catalog.installable) {
      throw Object.assign(
        new Error(catalog.installBlockReason ?? "本轮只安装含 skill 或 prompt 的包"),
        { statusCode: 400 },
      );
    }

    const latest = await this.registry.getLatest(name);
    const tarball = await this.registry.downloadTarball(latest);
    const tempDir = path.join(
      this.rootDir,
      "tmp",
      `${encodePackageDirName(name)}-${Date.now()}`,
    );
    try {
      const packageRoot = await extractNpmTarball(tarball, tempDir);
      const discovered = await discoverPackageResources(packageRoot, name);
      const skills = this.takeAvailableSkills(discovered.skills, discovered.warnings);
      const prompts = this.takeAvailablePrompts(
        discovered.prompts,
        discovered.warnings,
      );
      if (skills.length === 0 && prompts.length === 0) {
        throw Object.assign(new Error("本轮只安装含 skill 或 prompt 的包"), {
          statusCode: 400,
        });
      }
      const dest = this.packageDir(name, latest.version);
      await mkdir(path.dirname(dest), { recursive: true });
      await rm(dest, { recursive: true, force: true });
      await rename(packageRoot, dest);
      const record: InstalledPackage = {
        name,
        version: latest.version,
        enabled: true,
        installedAt: new Date().toISOString(),
        skills: skills.map((skill) =>
          toPublicSkill({ ...skill, dir: "", filePath: "" }),
        ),
        prompts: prompts.map((prompt) =>
          toPublicPrompt({ ...prompt, filePath: "", body: "" }),
        ),
        warnings: discovered.warnings,
      };
      this.ledger.push(record);
      await this.writeLedger();
      await this.rebuildIndexes();
      return record;
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }

  async setEnabled(name: string, enabled: boolean): Promise<InstalledPackage> {
    const record = this.requireInstalled(name);
    record.enabled = enabled;
    await this.writeLedger();
    await this.rebuildIndexes();
    return { ...record };
  }

  async uninstall(name: string): Promise<void> {
    const record = this.requireInstalled(name);
    this.ledger = this.ledger.filter((entry) => entry.name !== name);
    await this.writeLedger();
    await rm(this.packageDir(record.name, record.version), {
      recursive: true,
      force: true,
    });
    await this.rebuildIndexes();
  }

  async readSkillFile(skillName: string, relativePath = "SKILL.md"): Promise<string> {
    const skill = this.skills.get(skillName);
    if (!skill) {
      throw new Error(`read_skill: unknown skill ${skillName}`);
    }
    const target = path.resolve(skill.dir, relativePath);
    if (!isInside(skill.dir, target)) {
      throw new Error("read_skill: path escapes skill directory");
    }
    const realRoot = await realpathSafe(skill.dir);
    const realTarget = await realpathSafe(target);
    if (!isInside(realRoot, realTarget)) {
      throw new Error("read_skill: path escapes skill directory");
    }
    const info = await stat(realTarget);
    if (!info.isFile()) {
      throw new Error("read_skill: path is not a file");
    }
    if (info.size > 1_048_576) {
      throw new Error("read_skill: file exceeds size limit");
    }
    return readFile(realTarget, "utf8");
  }

  private takeAvailableSkills(
    skills: DiscoveredSkill[],
    warnings: string[],
  ): DiscoveredSkill[] {
    return skills.filter((skill) => {
      if (this.skills.has(skill.name)) {
        warnings.push(`跳过已存在的 skill：${skill.name}`);
        return false;
      }
      return true;
    });
  }

  private takeAvailablePrompts(
    prompts: DiscoveredPrompt[],
    warnings: string[],
  ): DiscoveredPrompt[] {
    return prompts.filter((prompt) => {
      if (this.prompts.has(prompt.name)) {
        warnings.push(`跳过已存在的 prompt：${prompt.name}`);
        return false;
      }
      return true;
    });
  }

  private async requireCatalogPackage(name: string): Promise<CatalogPackage> {
    const { cache } = await this.ensureCatalog({ required: true });
    const found = cache.packages.find((item) => item.name === name);
    if (!found) {
      throw Object.assign(new Error("该包不在当前目录中"), { statusCode: 404 });
    }
    return found;
  }

  private requireInstalled(name: string): InstalledPackage {
    const record = this.ledger.find((entry) => entry.name === name);
    if (!record) {
      throw Object.assign(new Error("该包尚未安装"), { statusCode: 404 });
    }
    return record;
  }

  private async ensureCatalog(options?: { required?: boolean }): Promise<{
    cache: CatalogCacheFile;
    stale: boolean;
  }> {
    const fresh =
      this.catalog &&
      Date.now() - Date.parse(this.catalog.fetchedAt) < CATALOG_TTL_MS;
    if (fresh && this.catalog) {
      return { cache: this.catalog, stale: false };
    }
    try {
      const packages = await this.registry.searchPiPackages();
      this.catalog = {
        fetchedAt: new Date().toISOString(),
        packages,
      };
      await writeJson(this.catalogPath(), this.catalog);
      return { cache: this.catalog, stale: false };
    } catch (error) {
      if (this.catalog) {
        return { cache: this.catalog, stale: true };
      }
      if (options?.required) {
        throw Object.assign(new Error("目录不可用，无法确认该包"), {
          statusCode: 503,
        });
      }
      throw error;
    }
  }

  private async rebuildIndexes(): Promise<void> {
    this.skills.clear();
    this.prompts.clear();
    for (const record of this.ledger) {
      const dir = this.packageDir(record.name, record.version);
      try {
        await stat(dir);
        record.missing = false;
      } catch {
        record.missing = true;
        record.warnings = [
          ...record.warnings.filter((item) => item !== "安装目录缺失"),
          "安装目录缺失",
        ];
        continue;
      }
      if (!record.enabled) {
        continue;
      }
      const discovered = await discoverPackageResources(dir, record.name);
      record.skills = discovered.skills.map(toPublicSkill);
      record.prompts = discovered.prompts.map(toPublicPrompt);
      record.warnings = discovered.warnings;
      for (const skill of discovered.skills) {
        if (!this.skills.has(skill.name)) {
          this.skills.set(skill.name, skill);
        }
      }
      for (const prompt of discovered.prompts) {
        if (!this.prompts.has(prompt.name)) {
          this.prompts.set(prompt.name, prompt);
        }
      }
    }
  }

  private packageDir(name: string, version: string): string {
    return path.join(
      this.rootDir,
      "npm",
      encodePackageDirName(name),
      version,
    );
  }

  private ledgerPath(): string {
    return path.join(this.rootDir, "installed.json");
  }

  private catalogPath(): string {
    return path.join(this.rootDir, "catalog-cache.json");
  }

  private async writeLedger(): Promise<void> {
    await writeJson(this.ledgerPath(), { packages: this.ledger });
  }
}

function toPublicSkill(skill: InstalledSkill): InstalledSkill {
  return {
    name: skill.name,
    description: skill.description,
    packageName: skill.packageName,
    disableModelInvocation: skill.disableModelInvocation,
  };
}

function toPublicPrompt(prompt: InstalledPrompt): InstalledPrompt {
  return {
    name: prompt.name,
    description: prompt.description,
    packageName: prompt.packageName,
    ...(prompt.argumentHint ? { argumentHint: prompt.argumentHint } : {}),
  };
}

async function readJson<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function realpathSafe(target: string): Promise<string> {
  const { realpath } = await import("node:fs/promises");
  return realpath(target);
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}
