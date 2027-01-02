import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function installPackageDependencies(packageDir: string): Promise<void> {
  const raw = JSON.parse(
    await readFile(path.join(packageDir, "package.json"), "utf8"),
  ) as {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
  };
  const names = [
    ...Object.keys(raw.dependencies ?? {}),
    ...Object.keys(raw.optionalDependencies ?? {}),
  ];
  if (names.length === 0) {
    return;
  }
  await execFileAsync(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["install", "--omit=dev", "--ignore-scripts"],
    { cwd: packageDir, timeout: 120_000 },
  );
}
