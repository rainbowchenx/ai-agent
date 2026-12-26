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
  return input.cwd ?? process.cwd();
}
