import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { mkdirSync } from "node:fs";
import { readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type PiSessionRecord = {
  id: string;
  title?: string;
  createdAt: Date;
  updatedAt: Date;
  workspaceRoot?: string;
  pinned?: boolean;
  archived?: boolean;
};

export type PiStoredMessageRow = {
  id: string;
  createdAt: string;
  message: AgentMessage;
};

type SessionLine = {
  type: "session";
  id: string;
  title?: string;
  createdAt: string;
  updatedAt: string;
  cwd: string;
  workspaceRoot?: string;
  pinned?: boolean;
  archived?: boolean;
};

type MessageLine = {
  type: "message";
  id: string;
  createdAt: string;
  message: AgentMessage;
};

const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

export function isSafeSessionId(id: string): boolean {
  return SESSION_ID_PATTERN.test(id);
}

export function assertSafeSessionId(id: string): void {
  if (!isSafeSessionId(id)) {
    throw new Error(`Invalid session id: ${id}`);
  }
}

function sessionFilePath(rootDir: string, id: string): string {
  assertSafeSessionId(id);
  return join(rootDir, `${id}.jsonl`);
}

function toSessionRecord(line: SessionLine): PiSessionRecord {
  return {
    id: line.id,
    title: line.title,
    createdAt: new Date(line.createdAt),
    updatedAt: new Date(line.updatedAt),
    ...(line.workspaceRoot ? { workspaceRoot: line.workspaceRoot } : {}),
    ...(line.pinned ? { pinned: true } : {}),
    ...(line.archived ? { archived: true } : {}),
  };
}

function parseJsonl(content: string): { header: SessionLine; messages: MessageLine[] } {
  const lines = content.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length === 0) {
    throw new Error("Empty session file");
  }
  let header: SessionLine;
  try {
    header = JSON.parse(lines[0]!) as SessionLine;
  } catch (cause) {
    throw new Error("Corrupt session JSONL", { cause });
  }
  if (header.type !== "session") {
    throw new Error("Invalid session JSONL: missing session header");
  }
  const messages: MessageLine[] = [];
  for (let i = 1; i < lines.length; i++) {
    let line: MessageLine;
    try {
      line = JSON.parse(lines[i]!) as MessageLine;
    } catch (cause) {
      throw new Error("Corrupt session JSONL", { cause });
    }
    if (line.type !== "message") {
      throw new Error("Invalid session JSONL: expected message line");
    }
    messages.push(line);
  }
  return { header, messages };
}

function serializeSessionFile(
  header: SessionLine,
  messages: MessageLine[],
): string {
  const rows = [JSON.stringify(header), ...messages.map((m) => JSON.stringify(m))];
  return `${rows.join("\n")}\n`;
}

async function readSessionFile(
  path: string,
): Promise<{ header: SessionLine; messages: MessageLine[] }> {
  const content = await readFile(path, "utf8");
  return parseJsonl(content);
}

async function atomicWriteFile(path: string, content: string): Promise<void> {
  const tmp = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await writeFile(tmp, content, "utf8");
  try {
    await rename(tmp, path);
  } catch {
    await unlink(path).catch(() => undefined);
    await rename(tmp, path);
  }
}

export class JsonlPiSessionStore {
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(private readonly rootDir: string) {
    mkdirSync(rootDir, { recursive: true });
  }

  getRootDir(): string {
    return this.rootDir;
  }

  private withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    const next = previous.then(fn, fn);
    this.locks.set(
      id,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  async create(input?: {
    title?: string;
    id?: string;
    workspaceRoot?: string;
  }): Promise<{ id: string }> {
    const id = input?.id ?? crypto.randomUUID();
    assertSafeSessionId(id);
    return this.withLock(id, async () => {
      const now = new Date().toISOString();
      const header: SessionLine = {
        type: "session",
        id,
        ...(input?.title !== undefined ? { title: input.title } : {}),
        createdAt: now,
        updatedAt: now,
        cwd: process.cwd(),
        ...(input?.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
      };
      const path = sessionFilePath(this.rootDir, id);
      await atomicWriteFile(path, serializeSessionFile(header, []));
      return { id };
    });
  }

  async list(): Promise<PiSessionRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.rootDir);
    } catch {
      return [];
    }
    const records: PiSessionRecord[] = [];
    for (const name of names) {
      if (!name.endsWith(".jsonl")) {
        continue;
      }
      const id = name.slice(0, -".jsonl".length);
      if (!isSafeSessionId(id)) {
        console.warn(`[sessions] skipping unsafe session file name: ${name}`);
        continue;
      }
      const path = join(this.rootDir, name);
      try {
        const { header } = await readSessionFile(path);
        records.push(toSessionRecord(header));
      } catch (error) {
        console.warn(
          `[sessions] skipping unreadable session file ${name}:`,
          error instanceof Error ? error.message : error,
        );
      }
    }
    records.sort((a, b) => {
      const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pin !== 0) {
        return pin;
      }
      return b.updatedAt.getTime() - a.updatedAt.getTime();
    });
    return records;
  }

  async get(id: string): Promise<PiSessionRecord | undefined> {
    const path = sessionFilePath(this.rootDir, id);
    try {
      const { header } = await readSessionFile(path);
      return toSessionRecord(header);
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return undefined;
      }
      throw error;
    }
  }

  async getMessages(id: string): Promise<AgentMessage[]> {
    const rows = await this.getMessageRows(id);
    return rows.map((row) => row.message);
  }

  async getMessageRows(id: string): Promise<PiStoredMessageRow[]> {
    const path = sessionFilePath(this.rootDir, id);
    const { messages } = await readSessionFile(path);
    return messages.map((line) => ({
      id: line.id,
      createdAt: line.createdAt,
      message: line.message,
    }));
  }

  async replaceMessages(
    id: string,
    messages: AgentMessage[],
  ): Promise<void> {
    assertSafeSessionId(id);
    await this.withLock(id, async () => {
      const path = sessionFilePath(this.rootDir, id);
      const { header } = await readSessionFile(path);
      const now = new Date().toISOString();
      header.updatedAt = now;
      const messageLines = messages.map((message) => ({
        type: "message" as const,
        id: crypto.randomUUID(),
        createdAt: now,
        message,
      }));
      await atomicWriteFile(path, serializeSessionFile(header, messageLines));
    });
  }

  async updateTitle(
    id: string,
    title: string | undefined,
  ): Promise<PiSessionRecord> {
    assertSafeSessionId(id);
    return this.withLock(id, async () => {
      const path = sessionFilePath(this.rootDir, id);
      const { header, messages } = await readSessionFile(path);
      header.updatedAt = new Date().toISOString();
      if (title === undefined || title === "") {
        delete header.title;
      } else {
        header.title = title;
      }
      await atomicWriteFile(path, serializeSessionFile(header, messages));
      return toSessionRecord(header);
    });
  }

  async updateFlags(
    id: string,
    flags: { pinned?: boolean; archived?: boolean },
  ): Promise<PiSessionRecord> {
    assertSafeSessionId(id);
    return this.withLock(id, async () => {
      const path = sessionFilePath(this.rootDir, id);
      const { header, messages } = await readSessionFile(path);
      if (flags.pinned !== undefined) {
        if (flags.pinned) {
          header.pinned = true;
        } else {
          delete header.pinned;
        }
      }
      if (flags.archived !== undefined) {
        if (flags.archived) {
          header.archived = true;
        } else {
          delete header.archived;
        }
      }
      await atomicWriteFile(path, serializeSessionFile(header, messages));
      return toSessionRecord(header);
    });
  }

  async bindWorkspace(id: string, workspaceRoot: string | undefined): Promise<PiSessionRecord> {
    assertSafeSessionId(id);
    return this.withLock(id, async () => {
      const path = sessionFilePath(this.rootDir, id);
      const { header, messages } = await readSessionFile(path);
      header.updatedAt = new Date().toISOString();
      if (!workspaceRoot) {
        delete header.workspaceRoot;
      } else {
        header.workspaceRoot = workspaceRoot;
      }
      await atomicWriteFile(path, serializeSessionFile(header, messages));
      return toSessionRecord(header);
    });
  }

  async delete(id: string): Promise<boolean> {
    assertSafeSessionId(id);
    return this.withLock(id, async () => {
      const path = sessionFilePath(this.rootDir, id);
      try {
        await unlink(path);
        return true;
      } catch (error) {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ENOENT"
        ) {
          return false;
        }
        throw error;
      }
    });
  }

  async appendMessages(id: string, messages: AgentMessage[]): Promise<string[]> {
    if (messages.length === 0) {
      return [];
    }
    assertSafeSessionId(id);
    return this.withLock(id, async () => {
      const path = sessionFilePath(this.rootDir, id);
      const { header, messages: existing } = await readSessionFile(path);
      const now = new Date().toISOString();
      header.updatedAt = now;
      const newLines = messages.map((message) => ({
        type: "message" as const,
        id: crypto.randomUUID(),
        createdAt: now,
        message,
      }));
      await atomicWriteFile(
        path,
        serializeSessionFile(header, [...existing, ...newLines]),
      );
      return newLines.map((line) => line.id);
    });
  }

  async removeMessageById(id: string, messageLineId: string): Promise<void> {
    assertSafeSessionId(id);
    await this.withLock(id, async () => {
      const path = sessionFilePath(this.rootDir, id);
      const { header, messages: existing } = await readSessionFile(path);
      const kept = existing.filter((line) => line.id !== messageLineId);
      if (kept.length === existing.length) {
        throw new Error(`Message line not found: ${messageLineId}`);
      }
      header.updatedAt = new Date().toISOString();
      await atomicWriteFile(path, serializeSessionFile(header, kept));
    });
  }
}
