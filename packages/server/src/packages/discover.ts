import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { InstalledPrompt, InstalledSkill } from "@agent2026/shared";
import { parseFrontmatter, isValidSkillName } from "./frontmatter.js";

const RESERVED_PROMPTS = new Set(["compact", "help"]);

export type DiscoveredSkill = InstalledSkill & {
  dir: string;
  filePath: string;
};

export type DiscoveredPrompt = InstalledPrompt & {
  filePath: string;
  body: string;
};

export type DiscoverResult = {
  skills: DiscoveredSkill[];
  prompts: DiscoveredPrompt[];
  extensions: string[];
  warnings: string[];
};

type PiManifest = {
  skills?: string[];
  prompts?: string[];
  extensions?: string[];
};

export async function discoverPackageResources(
  packageDir: string,
  packageName: string,
): Promise<DiscoverResult> {
  const warnings: string[] = [];
  const manifest = await readPiManifest(packageDir);
  const skillRoots = manifest.skills?.length
    ? await expandManifestPaths(packageDir, manifest.skills, warnings)
    : [path.join(packageDir, "skills")];
  const promptFiles = manifest.prompts?.length
    ? await expandManifestPaths(packageDir, manifest.prompts, warnings)
    : await listDirectMarkdown(path.join(packageDir, "prompts"));

  const skills: DiscoveredSkill[] = [];
  const seenSkills = new Set<string>();
  for (const root of skillRoots) {
    const found = await findSkillFiles(root);
    for (const filePath of found) {
      const skill = await loadSkill(filePath, packageName, warnings);
      if (!skill) {
        continue;
      }
      if (seenSkills.has(skill.name)) {
        warnings.push(`跳过重复 skill：${skill.name}`);
        continue;
      }
      seenSkills.add(skill.name);
      skills.push(skill);
    }
  }

  const prompts: DiscoveredPrompt[] = [];
  const seenPrompts = new Set<string>();
  for (const filePath of promptFiles) {
    if (!filePath.toLowerCase().endsWith(".md")) {
      continue;
    }
    const prompt = await loadPrompt(filePath, packageName, warnings);
    if (!prompt) {
      continue;
    }
    if (RESERVED_PROMPTS.has(prompt.name) || prompt.name.startsWith("skill:")) {
      warnings.push(`跳过保留 prompt 名：${prompt.name}`);
      continue;
    }
    if (seenPrompts.has(prompt.name)) {
      warnings.push(`跳过重复 prompt：${prompt.name}`);
      continue;
    }
    seenPrompts.add(prompt.name);
    prompts.push(prompt);
  }

  const extensions = await discoverExtensionEntries(
    packageDir,
    manifest,
    warnings,
  );

  return { skills, prompts, extensions, warnings };
}

export async function discoverExtensionEntries(
  packageDir: string,
  manifest?: PiManifest,
  warnings: string[] = [],
): Promise<string[]> {
  const resolvedManifest = manifest ?? (await readPiManifest(packageDir));
  if (resolvedManifest.extensions?.length) {
    return uniqueExistingFiles(
      packageDir,
      await expandManifestPaths(packageDir, resolvedManifest.extensions, warnings),
      warnings,
    );
  }
  return discoverConventionalExtensions(packageDir, warnings);
}

export async function findRootExtensionEntry(
  packageDir: string,
): Promise<string | undefined> {
  for (const name of ["index.ts", "index.js"]) {
    const filePath = path.join(packageDir, name);
    try {
      const info = await stat(filePath);
      if (info.isFile()) {
        return filePath;
      }
    } catch {
      // Root entry is optional.
    }
  }
  return undefined;
}

async function readPiManifest(packageDir: string): Promise<PiManifest> {
  try {
    const raw = JSON.parse(
      await readFile(path.join(packageDir, "package.json"), "utf8"),
    ) as { pi?: PiManifest };
    return raw.pi ?? {};
  } catch {
    return {};
  }
}

async function expandManifestPaths(
  packageDir: string,
  patterns: string[],
  warnings: string[],
): Promise<string[]> {
  const excluded = patterns
    .filter((item) => item.startsWith("!"))
    .map((item) => item.slice(1));
  const included = patterns.filter((item) => !item.startsWith("!"));
  const resolved: string[] = [];
  for (const pattern of included) {
    const matches = await matchPattern(packageDir, pattern);
    for (const match of matches) {
      const relative = path.relative(packageDir, match).replace(/\\/g, "/");
      if (excluded.some((item) => globMatch(relative, item))) {
        continue;
      }
      if (!isInside(packageDir, match)) {
        warnings.push(`忽略越出包目录的路径：${pattern}`);
        continue;
      }
      resolved.push(match);
    }
  }
  return resolved;
}

async function matchPattern(
  packageDir: string,
  pattern: string,
): Promise<string[]> {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized.includes("*")) {
    return [path.resolve(packageDir, normalized)];
  }
  const files = await walkFiles(packageDir);
  return files.filter((file) => {
    const relative = path.relative(packageDir, file).replace(/\\/g, "/");
    return globMatch(relative, normalized);
  });
}

function globMatch(value: string, pattern: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(value);
}

async function findSkillFiles(root: string): Promise<string[]> {
  try {
    const info = await stat(root);
    if (info.isFile() && path.basename(root) === "SKILL.md") {
      return [root];
    }
    if (!info.isDirectory()) {
      return [];
    }
  } catch {
    return [];
  }
  const found: string[] = [];
  await walkSkillDir(root, found);
  return found;
}

async function walkSkillDir(dir: string, found: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const skillFile = entries.find(
    (entry) => entry.isFile() && entry.name === "SKILL.md",
  );
  if (skillFile) {
    found.push(path.join(dir, "SKILL.md"));
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      await walkSkillDir(path.join(dir, entry.name), found);
    }
  }
}

async function listDirectMarkdown(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

async function walkFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(current: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(next);
      } else if (entry.isFile()) {
        found.push(next);
      }
    }
  }
  await walk(dir);
  return found;
}

async function loadSkill(
  filePath: string,
  packageName: string,
  warnings: string[],
): Promise<DiscoveredSkill | null> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch {
    warnings.push(`无法读取 skill：${filePath}`);
    return null;
  }
  const parsed = parseFrontmatter(raw);
  const description =
    typeof parsed.data.description === "string"
      ? parsed.data.description.trim()
      : "";
  if (!description || description.length > 1024) {
    warnings.push(`跳过缺少有效 description 的 skill：${filePath}`);
    return null;
  }
  const dir = path.dirname(filePath);
  const name =
    typeof parsed.data.name === "string" && parsed.data.name.trim()
      ? parsed.data.name.trim()
      : path.basename(dir);
  if (!isValidSkillName(name)) {
    warnings.push(`跳过名称不合法的 skill：${name}`);
    return null;
  }
  return {
    name,
    description,
    packageName,
    disableModelInvocation: parsed.data["disable-model-invocation"] === true,
    dir,
    filePath,
  };
}

async function loadPrompt(
  filePath: string,
  packageName: string,
  warnings: string[],
): Promise<DiscoveredPrompt | null> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch {
    warnings.push(`无法读取 prompt：${filePath}`);
    return null;
  }
  const parsed = parseFrontmatter(raw);
  const name = path.basename(filePath).replace(/\.md$/i, "");
  const firstLine =
    parsed.body
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? name;
  const description =
    typeof parsed.data.description === "string" && parsed.data.description.trim()
      ? parsed.data.description.trim()
      : firstLine;
  const argumentHint =
    typeof parsed.data["argument-hint"] === "string"
      ? parsed.data["argument-hint"]
      : undefined;
  return {
    name,
    description,
    packageName,
    ...(argumentHint ? { argumentHint } : {}),
    filePath,
    body: parsed.body,
  };
}

async function discoverConventionalExtensions(
  packageDir: string,
  warnings: string[],
): Promise<string[]> {
  const root = path.join(packageDir, "extensions");
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    const entryPath = path.join(root, entry.name);
    if (entry.isFile() && isExtensionFile(entry.name)) {
      found.push(entryPath);
      continue;
    }
    if (!entry.isDirectory()) {
      continue;
    }
    const nestedManifest = await readPiManifest(entryPath);
    if (nestedManifest.extensions?.length) {
      found.push(
        ...(await expandManifestPaths(entryPath, nestedManifest.extensions, warnings)),
      );
      continue;
    }
    for (const name of ["index.ts", "index.js"]) {
      const indexPath = path.join(entryPath, name);
      try {
        const info = await stat(indexPath);
        if (info.isFile()) {
          found.push(indexPath);
          break;
        }
      } catch {
        // Try the next conventional index name.
      }
    }
  }
  return uniqueExistingFiles(packageDir, found, warnings);
}

async function uniqueExistingFiles(
  packageDir: string,
  candidates: string[],
  warnings: string[],
): Promise<string[]> {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (!isInside(packageDir, resolved)) {
      warnings.push(`忽略越出包目录的路径：${candidate}`);
      continue;
    }
    try {
      const info = await stat(resolved);
      if (!info.isFile()) {
        continue;
      }
    } catch {
      continue;
    }
    if (seen.has(resolved)) {
      continue;
    }
    seen.add(resolved);
    found.push(resolved);
  }
  return found;
}

function isExtensionFile(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".ts") || lower.endsWith(".js");
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}
