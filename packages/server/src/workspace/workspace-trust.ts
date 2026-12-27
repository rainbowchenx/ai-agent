import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export type TrustedWorkspace = {
  path: string;
  realPath: string;
  trustedAt: string;
};

type TrustFile = {
  trusted: TrustedWorkspace[];
};

export class WorkspaceTrustStore {
  constructor(private readonly filePath: string) {
    mkdirSync(dirname(filePath), { recursive: true });
  }

  list(): TrustedWorkspace[] {
    return this.read().trusted;
  }

  async trust(inputPath: string): Promise<TrustedWorkspace> {
    const resolved = resolve(inputPath);
    if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
      throw new Error("工作区必须是已存在的目录");
    }
    const realPath = await realpath(resolved);
    const next: TrustedWorkspace = {
      path: resolved,
      realPath,
      trustedAt: new Date().toISOString(),
    };
    const current = this.read().trusted.filter(
      (item) => item.realPath !== realPath,
    );
    this.write({ trusted: [next, ...current] });
    return next;
  }

  unbind(realOrPath?: string): void {
    if (!realOrPath) {
      this.write({ trusted: [] });
      return;
    }
    const target = resolve(realOrPath);
    this.write({
      trusted: this.read().trusted.filter(
        (item) => item.path !== target && item.realPath !== target,
      ),
    });
  }

  async isTrusted(inputPath: string): Promise<boolean> {
    try {
      const realPath = await realpath(resolve(inputPath));
      return this.read().trusted.some((item) => item.realPath === realPath);
    } catch {
      return false;
    }
  }

  private read(): TrustFile {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as TrustFile;
      return {
        trusted: Array.isArray(parsed.trusted) ? parsed.trusted : [],
      };
    } catch {
      return { trusted: [] };
    }
  }

  private write(value: TrustFile): void {
    writeFileSync(this.filePath, `${JSON.stringify(value, null, 2)}\n`);
  }
}

const SENSITIVE_NAMES = new Set([
  ".env",
  "credentials.yaml",
  "auth.json",
  "id_rsa",
  "id_ed25519",
]);

export function isSensitiveFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    SENSITIVE_NAMES.has(lower) ||
    lower.startsWith(".env.") ||
    lower.endsWith(".pem") ||
    lower.endsWith(".key")
  );
}
