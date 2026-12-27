import { randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const DEFAULT_HOST = "127.0.0.1";
/** Default API port. Avoid 8741–8940 on Windows (Hyper-V excluded ranges → EACCES). */
export const DEFAULT_PORT = 9800;

export type ServerState = {
  host: string;
  port: number;
  baseUrl: string;
  pid?: number;
  reused: boolean;
  instanceId?: string;
};

export type InstanceIdentity = {
  instanceId: string;
  token: string;
};

export type ServerAuth = {
  baseUrl: string;
  token: string;
  instanceId: string;
};

export type SpawnPlan =
  | { kind: "reuse"; host: string; port: number }
  | {
      kind: "spawn";
      command: string;
      args: string[];
      cwd: string;
      host: string;
      port: number;
    };

export type FetchImpl = (
  input: string,
  init?: { signal?: AbortSignal },
) => Promise<Response>;

export type ServerManagerOptions = {
  userDataDir: string;
  repoRoot: string;
  isDev: boolean;
  host?: string;
  port?: number;
  fetchImpl?: FetchImpl;
  spawnImpl?: typeof spawn;
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
};

export function healthUrl(host: string, port: number): string {
  return `http://${host}:${port}/health`;
}

export function serverStatePath(userDataDir: string): string {
  return join(userDataDir, "server.json");
}

export function instanceIdentityPath(userDataDir: string): string {
  return join(userDataDir, "instance.json");
}

export function loadOrCreateInstanceIdentity(
  userDataDir: string,
): InstanceIdentity {
  mkdirSync(userDataDir, { recursive: true });
  const path = instanceIdentityPath(userDataDir);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<InstanceIdentity>;
    if (
      typeof parsed.instanceId === "string" &&
      parsed.instanceId.length > 0 &&
      typeof parsed.token === "string" &&
      parsed.token.length > 0
    ) {
      return { instanceId: parsed.instanceId, token: parsed.token };
    }
  } catch {
    // create a fresh identity below
  }
  const created = {
    instanceId: randomUUID(),
    token: randomBytes(32).toString("hex"),
  };
  writeFileSync(path, `${JSON.stringify(created, null, 2)}\n`, { mode: 0o600 });
  return created;
}

export function findRepoRoot(startDir: string): string {
  let dir = startDir;
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  throw new Error(`Cannot find repo root (pnpm-workspace.yaml) from ${startDir}`);
}

export function resolveServerDistEntry(repoRoot: string): string | undefined {
  const candidate = join(repoRoot, "packages", "server", "dist", "index.js");
  return existsSync(candidate) ? candidate : undefined;
}

export function writeServerState(userDataDir: string, state: ServerState): void {
  mkdirSync(userDataDir, { recursive: true });
  writeFileSync(serverStatePath(userDataDir), `${JSON.stringify(state, null, 2)}\n`);
}

export function resolveSpawnPlan(opts: {
  isDev: boolean;
  repoRoot: string;
  existingHealthy: boolean;
  host?: string;
  port?: number;
  serverDistEntry?: string;
}): SpawnPlan {
  const host = opts.host ?? DEFAULT_HOST;
  const port = opts.port ?? DEFAULT_PORT;
  if (opts.isDev && opts.existingHealthy) {
    return { kind: "reuse", host, port };
  }

  const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const tsxPlan: Extract<SpawnPlan, { kind: "spawn" }> = {
    kind: "spawn",
    command: pnpmCommand,
    args: ["--filter", "@agent2026/server", "exec", "tsx", "src/index.ts"],
    cwd: opts.repoRoot,
    host,
    port,
  };

  if (opts.isDev || !opts.serverDistEntry) {
    return tsxPlan;
  }

  return {
    kind: "spawn",
    command: process.execPath,
    args: [opts.serverDistEntry],
    cwd: opts.repoRoot,
    host,
    port,
  };
}

export async function probeHealth(
  url: string,
  fetchImpl: FetchImpl,
  timeoutMs = 800,
): Promise<{ ok: boolean; instanceId?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) {
      return { ok: false };
    }
    const body = (await res.json()) as { ok?: boolean; instanceId?: string };
    return {
      ok: body.ok === true,
      ...(typeof body.instanceId === "string"
        ? { instanceId: body.instanceId }
        : {}),
    };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export function killProcessTree(
  pid: number,
  spawnImpl: typeof spawn = spawn,
): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      const child = spawnImpl("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
      return;
    }
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already gone
    }
    resolve();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Merge repo `.env` into spawn env when keys are not already set (DEV convenience). */
export function loadRepoDotEnv(repoRoot: string): Record<string, string> {
  const path = join(repoRoot, ".env");
  if (!existsSync(path)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      out[key] = value;
    }
  }
  return out;
}

export class ServerManager {
  private child: ChildProcess | null = null;
  private state: ServerState | null = null;
  private identity: InstanceIdentity | null = null;

  constructor(private readonly opts: ServerManagerOptions) {}

  getBaseUrl(): string {
    if (!this.state) {
      throw new Error("Server has not been started");
    }
    return this.state.baseUrl;
  }

  getAuth(): ServerAuth {
    if (!this.state || !this.identity) {
      throw new Error("Server has not been started");
    }
    return {
      baseUrl: this.state.baseUrl,
      token: this.identity.token,
      instanceId: this.identity.instanceId,
    };
  }

  async start(): Promise<ServerState> {
    const host = this.opts.host ?? DEFAULT_HOST;
    const requestedPort = this.opts.port ?? DEFAULT_PORT;
    const fetchImpl = this.opts.fetchImpl ?? fetch;
    this.identity = loadOrCreateInstanceIdentity(this.opts.userDataDir);

    let port = requestedPort;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const probe = await probeHealth(healthUrl(host, port), fetchImpl);
      const ours =
        probe.ok && probe.instanceId === this.identity.instanceId;
      if (ours && this.opts.isDev) {
        this.state = {
          host,
          port,
          baseUrl: `http://${host}:${port}`,
          reused: true,
          instanceId: this.identity.instanceId,
        };
        writeServerState(this.opts.userDataDir, this.state);
        return this.state;
      }
      if (probe.ok && !ours) {
        port += 1;
        continue;
      }
      return this.spawnAndWait(host, port);
    }
    throw new Error("No free local port for the agent server");
  }

  private async spawnAndWait(host: string, port: number): Promise<ServerState> {
    const url = healthUrl(host, port);
    const fetchImpl = this.opts.fetchImpl ?? fetch;
    const plan = resolveSpawnPlan({
      isDev: this.opts.isDev,
      repoRoot: this.opts.repoRoot,
      existingHealthy: false,
      host,
      port,
      serverDistEntry: resolveServerDistEntry(this.opts.repoRoot),
    });
    if (plan.kind !== "spawn") {
      throw new Error("Expected spawn plan");
    }

    const spawnImpl = this.opts.spawnImpl ?? spawn;
    const spawnOpts: SpawnOptions = {
      cwd: plan.cwd,
      env: {
        ...process.env,
        ...loadRepoDotEnv(this.opts.repoRoot),
        HOST: host,
        PORT: String(port),
        WORKSPACE_ROOT: this.opts.repoRoot,
        AGENT2026_INSTANCE_TOKEN: this.identity?.token,
        AGENT2026_INSTANCE_ID: this.identity?.instanceId,
        AGENT2026_REQUIRE_WORKSPACE_TRUST: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      // .cmd shims (pnpm.cmd) require a shell on Windows.
      shell: process.platform === "win32",
    };
    this.child = spawnImpl(plan.command, plan.args, spawnOpts);
    this.child.stdout?.on("data", (chunk: Buffer) => {
      process.stdout.write(`[server] ${chunk.toString()}`);
    });
    this.child.stderr?.on("data", (chunk: Buffer) => {
      process.stderr.write(`[server] ${chunk.toString()}`);
    });

    const timeoutMs = this.opts.waitTimeoutMs ?? 60_000;
    const pollMs = this.opts.pollIntervalMs ?? 200;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const probe = await probeHealth(url, fetchImpl);
      if (probe.ok && probe.instanceId === this.identity?.instanceId) {
        this.state = {
          host,
          port,
          baseUrl: `http://${host}:${port}`,
          pid: this.child.pid,
          reused: false,
          instanceId: this.identity?.instanceId,
        };
        writeServerState(this.opts.userDataDir, this.state);
        return this.state;
      }
      await sleep(pollMs);
    }

    await this.stop();
    throw new Error(`Agent server did not become healthy at ${url}`);
  }

  async stop(): Promise<void> {
    const pid = this.child?.pid;
    this.child = null;
    if (pid == null) {
      return;
    }
    const spawnImpl = this.opts.spawnImpl ?? spawn;
    await killProcessTree(pid, spawnImpl);
  }
}
