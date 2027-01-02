import {
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type {
  CatalogPackage,
  InstalledCommand,
  InstalledPackage,
  InstalledPrompt,
  InstalledSkill,
  InstalledTool,
  ListCatalogResponse,
  PackageResourceType,
} from "@agent2026/shared";
import {
  CATALOG_PAGE_SIZE,
  CATALOG_TTL_MS,
  attachInstalled,
  catalogInstallability,
  filterCatalog,
  presentCatalogPackage,
  resolveCatalogTypes,
  typesFromKeywords,
  uniqueCatalogPackages,
  type CatalogCacheFile,
} from "./catalog.js";
import {
  discoverPackageResources,
  findRootExtensionEntry,
  type DiscoveredPrompt,
  type DiscoveredSkill,
} from "./discover.js";
import type { ExtensionHost } from "./extension-api.js";
import {
  loadPackageExtensions,
  type LoadedCommand,
} from "./extension-loader.js";
import { installPackageDependencies } from "./install-deps.js";
import { encodePackageDirName, isValidNpmPackageName } from "./npm-name.js";
import type { PackageRegistry } from "./registry.js";
import { extractNpmTarball } from "./tarball.js";

const RESERVED_TOOLS = new Set([
  "read_file",
  "list_dir",
  "search_text",
  "http_fetch",
  "read_skill",
  "ask_user",
]);
const RESERVED_COMMANDS = new Set(["compact", "help"]);
const DEPS_FAILED_PREFIX = "依赖安装失败";

type LedgerFile = {
  packages: InstalledPackage[];
};

export type EnabledSkill = DiscoveredSkill;
export type EnabledPrompt = DiscoveredPrompt;

export class PackageStore {
  private catalog: CatalogCacheFile | null = null;
  private catalogRefresh: Promise<void> | null = null;
  private catalogRetryAt = 0;
  private degradedCatalog: {
    key: string;
    fetchedAt: number;
    result: ListCatalogResponse;
  } | null = null;
  private ledger: InstalledPackage[] = [];
  private skills = new Map<string, EnabledSkill>();
  private prompts = new Map<string, EnabledPrompt>();
  private tools = new Map<string, AgentTool>();
  private commands = new Map<string, LoadedCommand>();
  private confirmHandler: ExtensionHost["confirm"] = async () => false;
  private runConfirm: ExtensionHost["confirm"] | null = null;
  private runSessionId: string | undefined;

  constructor(
    private readonly rootDir: string,
    private readonly registry: PackageRegistry,
    private readonly options: {
      installDeps?: (packageDir: string) => Promise<void>;
    } = {},
  ) {}

  setConfirmHandler(handler: ExtensionHost["confirm"]): void {
    this.confirmHandler = handler;
  }

  bindRunConfirm(handler: ExtensionHost["confirm"], sessionId?: string): void {
    this.runConfirm = handler;
    this.runSessionId = sessionId;
  }

  clearRunConfirm(): void {
    this.runConfirm = null;
    this.runSessionId = undefined;
  }

  async load(): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
    const cached = await readJson<CatalogCacheFile>(this.catalogPath());
    this.catalog = cached
      ? { ...cached, packages: uniqueCatalogPackages(cached.packages) }
      : null;
    const ledger = await readJson<LedgerFile>(this.ledgerPath());
    this.ledger = (ledger?.packages ?? []).map((entry) => ({
      ...entry,
      tools: entry.tools ?? [],
      commands: entry.commands ?? [],
    }));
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

  listEnabledTools(): InstalledTool[] {
    return [...this.tools.values()].map((tool) => ({
      name: tool.name,
      description: tool.description,
      packageName: this.packageNameForTool(tool.name),
    }));
  }

  listEnabledCommands(): InstalledCommand[] {
    return [...this.commands.values()].map((command) => ({
      name: command.name,
      description: command.description,
      packageName: command.packageName,
    }));
  }

  listAgentTools(): AgentTool[] {
    return [...this.tools.values()];
  }

  async runCommand(
    name: string,
    args: string,
    sessionId?: string,
  ): Promise<{ text: string; notices: string[] }> {
    const command = this.commands.get(name);
    if (!command) {
      throw Object.assign(new Error(`未找到已启用的命令：${name}`), {
        statusCode: 404,
      });
    }
    return command.run(args, { sessionId });
  }

  getEnabledSkill(name: string): EnabledSkill | undefined {
    return this.skills.get(name);
  }

  getEnabledPrompt(name: string): EnabledPrompt | undefined {
    return this.prompts.get(name);
  }

  async getCatalogPackage(name: string): Promise<CatalogPackage> {
    return this.requireCatalogPackage(name);
  }

  async getCatalog(query: {
    q?: string;
    type?: string;
    page?: number;
    installable?: boolean;
  }): Promise<ListCatalogResponse> {
    const page = Math.max(1, query.page ?? 1);
    const cached = this.catalog;
    const fresh =
      cached && Date.now() - Date.parse(cached.fetchedAt) < CATALOG_TTL_MS;
    if (cached) {
      if (this.registry.listPiPackages && !fresh) {
        void this.startCatalogRefresh();
      }
      const attached = cached.packages.map((item) =>
        presentCatalogPackage(attachInstalled(item, this.ledger)),
      );
      const filtered = filterCatalog(attached, { ...query, page });
      return {
        ...filtered,
        fetchedAt: cached.fetchedAt,
        ...(fresh ? {} : { stale: true }),
        ...(this.catalogRefresh ? { syncing: true } : {}),
      };
    }
    const key = JSON.stringify({
      q: query.q ?? "",
      type: query.type ?? "",
      installable: Boolean(query.installable),
      page,
    });
    if (
      this.degradedCatalog &&
      this.degradedCatalog.key === key &&
      Date.now() - this.degradedCatalog.fetchedAt < 15_000
    ) {
      if (
        this.registry.listPiPackages &&
        Date.now() >= this.catalogRetryAt
      ) {
        void this.startCatalogRefresh();
      }
      return {
        ...this.degradedCatalog.result,
        items: this.degradedCatalog.result.items.map((item) =>
          presentCatalogPackage(attachInstalled(item, this.ledger)),
        ),
        ...(this.catalogRefresh ? { syncing: true } : {}),
      };
    }
    const result = await this.registry.searchCatalog({
      q: query.q,
      type: query.type,
      page,
      installable: query.installable,
    });
    const response: ListCatalogResponse = {
      items: result.items.map((item) =>
        presentCatalogPackage(attachInstalled(item, this.ledger)),
      ),
      total: result.total,
      page,
      pageSize: CATALOG_PAGE_SIZE,
      fetchedAt: new Date().toISOString(),
    };
    this.degradedCatalog = {
      key,
      fetchedAt: Date.now(),
      result: response,
    };
    if (this.registry.listPiPackages && Date.now() >= this.catalogRetryAt) {
      void this.startCatalogRefresh();
    }
    return {
      ...response,
      ...(this.catalogRefresh ? { syncing: true } : {}),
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
        new Error(catalog.installBlockReason ?? "主题包目前不能安装"),
        { statusCode: 400 },
      );
    }

    const latest = await this.registry.getLatest(name);
    return this.installVersion(name, latest, {
      replace: false,
      enabled: true,
      types: catalog.types,
    });
  }

  async setEnabled(name: string, enabled: boolean): Promise<InstalledPackage> {
    const record = this.requireInstalled(name);
    record.enabled = enabled;
    await this.writeLedger();
    await this.rebuildIndexes();
    return { ...record };
  }

  async update(name: string): Promise<InstalledPackage> {
    const record = this.requireInstalled(name);
    const latest = await this.registry.getLatest(name);
    if (latest.version === record.version) {
      return { ...record };
    }
    const catalog = await this.requireCatalogPackage(name);
    if (!catalog.installable) {
      throw Object.assign(
        new Error(catalog.installBlockReason ?? "主题包目前不能安装"),
        { statusCode: 400 },
      );
    }
    const previousVersion = record.version;
    const previousEnabled = record.enabled;
    const installed = await this.installVersion(name, latest, {
      replace: true,
      enabled: previousEnabled,
      types: catalog.types,
    });
    if (previousVersion !== latest.version) {
      await rm(this.packageDir(name, previousVersion), {
        recursive: true,
        force: true,
      });
    }
    return installed;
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

  private async installVersion(
    name: string,
    latest: Awaited<ReturnType<PackageRegistry["getLatest"]>>,
    options: { replace: boolean; enabled: boolean; types: PackageResourceType[] },
  ): Promise<InstalledPackage> {
    const tarball = await this.registry.downloadTarball(latest);
    const tempDir = path.join(
      this.rootDir,
      "tmp",
      `${encodePackageDirName(name)}-${Date.now()}`,
    );
    try {
      const packageRoot = await extractNpmTarball(tarball, tempDir);
      const warnings: string[] = [];
      let depsFailed = false;
      try {
        await (this.options.installDeps ?? installPackageDependencies)(packageRoot);
      } catch (error) {
        depsFailed = true;
        const message = error instanceof Error ? error.message : String(error);
        warnings.push(`${DEPS_FAILED_PREFIX}：${message}`);
      }
      const discovered = await discoverPackageResources(packageRoot, name);
      warnings.push(...discovered.warnings);
      const skills = this.takeAvailableSkills(
        discovered.skills,
        warnings,
        options.replace ? name : undefined,
      );
      const prompts = this.takeAvailablePrompts(
        discovered.prompts,
        warnings,
        options.replace ? name : undefined,
      );
      const entries = await this.resolveExtensionEntries(
        packageRoot,
        discovered,
        options.types,
        skills.length,
        prompts.length,
      );
      if (skills.length === 0 && prompts.length === 0 && entries.length === 0) {
        throw Object.assign(
          new Error("这个包里没有可安装的技能、提示词或扩展"),
          { statusCode: 400 },
        );
      }
      const dest = this.packageDir(name, latest.version);
      await mkdir(path.dirname(dest), { recursive: true });
      await rm(dest, { recursive: true, force: true });
      await rename(packageRoot, dest);
      const record: InstalledPackage = {
        name,
        version: latest.version,
        enabled: options.enabled,
        installedAt: new Date().toISOString(),
        skills: skills.map((skill) =>
          toPublicSkill({ ...skill, dir: "", filePath: "" }),
        ),
        prompts: prompts.map((prompt) =>
          toPublicPrompt({ ...prompt, filePath: "", body: "" }),
        ),
        tools: [],
        commands: [],
        warnings,
      };
      if (depsFailed) {
        record.warnings = warnings;
      }
      if (options.replace) {
        this.ledger = this.ledger.map((entry) =>
          entry.name === name ? record : entry,
        );
      } else {
        this.ledger.push(record);
      }
      await this.writeLedger();
      await this.rebuildIndexes();
      return { ...this.requireInstalled(name) };
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }

  private takeAvailableSkills(
    skills: DiscoveredSkill[],
    warnings: string[],
    ignorePackage?: string,
  ): DiscoveredSkill[] {
    return skills.filter((skill) => {
      const existing = this.skills.get(skill.name);
      if (existing && existing.packageName !== ignorePackage) {
        warnings.push(`跳过已存在的 skill：${skill.name}`);
        return false;
      }
      return true;
    });
  }

  private takeAvailablePrompts(
    prompts: DiscoveredPrompt[],
    warnings: string[],
    ignorePackage?: string,
  ): DiscoveredPrompt[] {
    return prompts.filter((prompt) => {
      const existing = this.prompts.get(prompt.name);
      if (existing && existing.packageName !== ignorePackage) {
        warnings.push(`跳过已存在的 prompt：${prompt.name}`);
        return false;
      }
      return true;
    });
  }

  private async requireCatalogPackage(name: string): Promise<CatalogPackage> {
    const fromCache = this.catalog?.packages.find((item) => item.name === name);
    let latest;
    try {
      latest = await this.registry.getLatest(name);
    } catch (error) {
      if (fromCache) {
        return presentCatalogPackage(attachInstalled(fromCache, this.ledger));
      }
      if (
        typeof error === "object" &&
        error &&
        "statusCode" in error &&
        error.statusCode === 503
      ) {
        throw error;
      }
      throw Object.assign(new Error("该包不在当前目录中"), { statusCode: 404 });
    }
    const keywords = latest.keywords.map((item) => item.toLowerCase());
    if (!fromCache && !keywords.includes("pi-package")) {
      throw Object.assign(new Error("该包不在当前目录中"), { statusCode: 404 });
    }
    const types = resolveCatalogTypes({
      keywords: latest.keywords,
      pi: latest.pi,
    });
    const install = catalogInstallability(types);
    return presentCatalogPackage(
      attachInstalled(
        {
          name,
          version: latest.version,
          description: latest.description || fromCache?.description || "",
          author: latest.author || fromCache?.author || "",
          downloadsMonthly: fromCache?.downloadsMonthly ?? 0,
          updatedAt: latest.updatedAt || fromCache?.updatedAt || "",
          types,
          installable: install.installable,
          ...(install.installBlockReason
            ? { installBlockReason: install.installBlockReason }
            : {}),
          ...(fromCache?.npmUrl ? { npmUrl: fromCache.npmUrl } : {}),
          ...(fromCache?.homepage ? { homepage: fromCache.homepage } : {}),
        },
        this.ledger,
      ),
    );
  }

  private startCatalogRefresh(): Promise<void> {
    if (!this.catalogRefresh) {
      this.catalogRefresh = this.refreshCatalog()
        .catch(() => {
          this.catalogRetryAt = Date.now() + 30_000;
        })
        .finally(() => {
          this.catalogRefresh = null;
        });
    }
    return this.catalogRefresh;
  }

  private async refreshCatalog(): Promise<void> {
    if (!this.registry.listPiPackages) {
      return;
    }
    const packages = uniqueCatalogPackages(await this.registry.listPiPackages());
    this.catalog = {
      fetchedAt: new Date().toISOString(),
      packages,
    };
    await writeJson(this.catalogPath(), this.catalog);
  }

  private requireInstalled(name: string): InstalledPackage {
    const record = this.ledger.find((entry) => entry.name === name);
    if (!record) {
      throw Object.assign(new Error("该包尚未安装"), { statusCode: 404 });
    }
    return record;
  }

  private async rebuildIndexes(): Promise<void> {
    this.skills.clear();
    this.prompts.clear();
    this.tools.clear();
    this.commands.clear();
    for (const record of this.ledger) {
      const dir = this.packageDir(record.name, record.version);
      try {
        await stat(dir);
        record.missing = false;
      } catch {
        record.missing = true;
        record.tools = [];
        record.commands = [];
        record.warnings = [
          ...record.warnings.filter((item) => item !== "安装目录缺失"),
          "安装目录缺失",
        ];
        continue;
      }
      if (!record.enabled) {
        record.tools = [];
        record.commands = [];
        continue;
      }
      const discovered = await discoverPackageResources(dir, record.name);
      const depsWarnings = record.warnings.filter((item) =>
        item.startsWith(DEPS_FAILED_PREFIX),
      );
      record.skills = discovered.skills.map(toPublicSkill);
      record.prompts = discovered.prompts.map(toPublicPrompt);
      record.warnings = [...depsWarnings, ...discovered.warnings];
      record.tools = [];
      record.commands = [];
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
      if (depsWarnings.length > 0) {
        continue;
      }
      const types =
        this.catalog?.packages.find((item) => item.name === record.name)?.types ??
        [];
      const entries = await this.resolveExtensionEntries(
        dir,
        discovered,
        types,
        discovered.skills.length,
        discovered.prompts.length,
      );
      if (entries.length === 0) {
        continue;
      }
      const loaded = await loadPackageExtensions({
        packageDir: dir,
        packageName: record.name,
        entries,
        host: {
          confirm: (sessionId, title, message) =>
            this.runConfirm
              ? this.runConfirm(sessionId ?? this.runSessionId, title, message)
              : this.confirmHandler(sessionId, title, message),
        },
      });
      record.warnings = [...record.warnings, ...loaded.warnings];
      for (const tool of loaded.tools) {
        if (RESERVED_TOOLS.has(tool.name) || this.tools.has(tool.name)) {
          record.warnings.push(`跳过冲突的工具：${tool.name}`);
          continue;
        }
        this.tools.set(tool.name, tool);
        record.tools.push({
          name: tool.name,
          description: tool.description,
          packageName: record.name,
        });
      }
      for (const command of loaded.commands) {
        if (
          RESERVED_COMMANDS.has(command.name) ||
          command.name.startsWith("skill:") ||
          this.prompts.has(command.name) ||
          this.commands.has(command.name)
        ) {
          record.warnings.push(`跳过冲突的命令：${command.name}`);
          continue;
        }
        this.commands.set(command.name, command);
        record.commands.push({
          name: command.name,
          description: command.description,
          packageName: record.name,
        });
      }
    }
    await this.writeLedger();
  }

  private async resolveExtensionEntries(
    packageDir: string,
    discovered: { extensions: string[] },
    types: PackageResourceType[],
    skillCount: number,
    promptCount: number,
  ): Promise<string[]> {
    if (discovered.extensions.length > 0) {
      return discovered.extensions;
    }
    const allowRoot =
      types.includes("extension") ||
      (types.length === 0 && skillCount === 0 && promptCount === 0);
    if (!allowRoot) {
      return [];
    }
    const root = await findRootExtensionEntry(packageDir);
    return root ? [root] : [];
  }

  private packageNameForTool(toolName: string): string {
    for (const record of this.ledger) {
      if (record.tools.some((tool) => tool.name === toolName)) {
        return record.name;
      }
    }
    return "";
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
