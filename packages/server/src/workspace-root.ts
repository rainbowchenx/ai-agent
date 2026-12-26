import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

function findPnpmWorkspaceRoot(start: string): string | undefined {
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, "pnpm-workspace.yaml"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

export function resolveWorkspaceRoot(input: {
  explicit?: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
} = {}): string {
  const explicit = input.explicit?.trim();
  if (explicit) {
    return explicit;
  }
  const env = input.env ?? process.env;
  const fromEnv = env.WORKSPACE_ROOT?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  const cwd = input.cwd ?? process.cwd();
  return findPnpmWorkspaceRoot(cwd) ?? cwd;
}
