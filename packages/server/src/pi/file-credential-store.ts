import type {
  Credential,
  CredentialInfo,
  CredentialStore,
} from "@earendil-works/pi-ai";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

type AuthFile = Record<string, Credential>;

function isCredential(value: unknown): value is Credential {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const type = (value as { type?: unknown }).type;
  return type === "api_key" || type === "oauth";
}

async function readAuthFile(authPath: string): Promise<AuthFile> {
  try {
    const raw = await readFile(authPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: AuthFile = {};
    for (const [providerId, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (isCredential(value)) {
        out[providerId] = value;
      }
    }
    return out;
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return {};
    }
    throw error;
  }
}

async function writeAuthFile(authPath: string, data: AuthFile): Promise<void> {
  await mkdir(dirname(authPath), { recursive: true });
  await writeFile(authPath, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

export function createFileCredentialStore(authPath: string): CredentialStore {
  let chain: Promise<unknown> = Promise.resolve();

  const runSerialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  return {
    read(providerId) {
      return runSerialized(async () => {
        const file = await readAuthFile(authPath);
        return file[providerId];
      });
    },

    list() {
      return runSerialized(async () => {
        const file = await readAuthFile(authPath);
        const infos: CredentialInfo[] = [];
        for (const [providerId, credential] of Object.entries(file)) {
          infos.push({ providerId, type: credential.type });
        }
        return infos;
      });
    },

    modify(providerId, fn) {
      return runSerialized(async () => {
        const file = await readAuthFile(authPath);
        const current = file[providerId];
        const next = await fn(current);
        if (next === undefined) {
          return current;
        }
        file[providerId] = next;
        await writeAuthFile(authPath, file);
        return next;
      });
    },

    delete(providerId) {
      return runSerialized(async () => {
        const file = await readAuthFile(authPath);
        if (!(providerId in file)) {
          return;
        }
        delete file[providerId];
        if (Object.keys(file).length === 0) {
          await writeAuthFile(authPath, file);
          return;
        }
        await writeAuthFile(authPath, file);
      });
    },
  };
}