import { execFile } from "node:child_process";
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const STUBBED_PEERS = new Set([
  "@earendil-works/pi-coding-agent",
  "@mariozechner/pi-coding-agent",
  "@earendil-works/pi-tui",
  "@mariozechner/pi-tui",
]);

export async function installPackageDependencies(packageDir: string): Promise<void> {
  const raw = JSON.parse(
    await readFile(path.join(packageDir, "package.json"), "utf8"),
  ) as {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  };
  const names = [
    ...Object.keys(raw.dependencies ?? {}),
    ...Object.keys(raw.optionalDependencies ?? {}),
  ];
  if (names.length > 0) {
    await runNpm(packageDir, ["install", "--omit=dev", "--ignore-scripts"]);
  }
  const missingPeers: string[] = [];
  for (const name of Object.keys(raw.peerDependencies ?? {})) {
    if (STUBBED_PEERS.has(name) || raw.peerDependenciesMeta?.[name]?.optional) {
      continue;
    }
    try {
      await access(path.join(packageDir, "node_modules", name));
    } catch {
      missingPeers.push(name);
    }
  }
  if (missingPeers.length > 0) {
    await installMissingPeers(packageDir, missingPeers);
  }
}

async function installMissingPeers(
  packageDir: string,
  peers: string[],
): Promise<void> {
  const tempDir = await mkdtemp(path.join(tmpdir(), "agent2026-peer-"));
  try {
    await writeFile(
      path.join(tempDir, "package.json"),
      `${JSON.stringify({ name: "peer-install", private: true }, null, 2)}\n`,
      "utf8",
    );
    await runNpm(tempDir, ["install", "--omit=dev", "--ignore-scripts", ...peers]);
    await copyMissingModules(
      path.join(tempDir, "node_modules"),
      path.join(packageDir, "node_modules"),
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function copyMissingModules(fromDir: string, toDir: string): Promise<void> {
  await mkdir(toDir, { recursive: true });
  for (const entry of await readdir(fromDir)) {
    if (entry === ".bin" || entry === ".package-lock.json") {
      continue;
    }
    const from = path.join(fromDir, entry);
    const to = path.join(toDir, entry);
    if (entry.startsWith("@")) {
      await mkdir(to, { recursive: true });
      await copyMissingModules(from, to);
      continue;
    }
    try {
      await access(to);
    } catch {
      await cp(from, to, { recursive: true });
    }
  }
}

async function runNpm(packageDir: string, args: string[]): Promise<void> {
  if (process.platform === "win32") {
    await execFileAsync(
      "cmd.exe",
      ["/d", "/s", "/c", `npm.cmd ${args.join(" ")}`],
      { cwd: packageDir, timeout: 120_000, windowsHide: true },
    );
    return;
  }
  await execFileAsync("npm", args, {
    cwd: packageDir,
    timeout: 120_000,
  });
}
