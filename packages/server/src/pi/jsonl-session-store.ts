import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { mkdirSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type PiSessionRecord = {
  id: string;
  title?: string;
  createdAt: Date;
  updatedAt: Date;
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
};

type MessageLine = {
  type: "message";
  id: string;
  createdAt: string;
  message: AgentMessage;
};

function sessionFilePath(rootDir: string, id: string): string {
  return join(rootDir, `${id}.jsonl`);
}

function toSessionRecord(line: SessionLine): PiSessionRecord {
  return {
    id: line.id,
    title: line.title,
    createdAt: new Date(line.createdAt),
    updatedAt: new Date(line.updatedAt),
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

export class JsonlPiSessionStore {
  constructor(private readonly rootDir: string) {
    mkdirSync(rootDir, { recursive: true });
  }

  async create(input?: { title?: string; id?: string }): Promise<{ id: string }> {
    const id = input?.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    const header: SessionLine = {
      type: "session",
      id,
      ...(input?.title !== undefined ? { title: input.title } : {}),
      createdAt: now,
      updatedAt: now,
      cwd: process.cwd(),
    };
    const path = sessionFilePath(this.rootDir, id);
    await writeFile(path, serializeSessionFile(header, []), "utf8");
    return { id };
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
      const path = join(this.rootDir, name);
      const { header } = await readSessionFile(path);
      records.push(toSessionRecord(header));
    }
    records.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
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
    await writeFile(path, serializeSessionFile(header, messageLines), "utf8");
  }

  async appendMessages(id: string, messages: AgentMessage[]): Promise<void> {
    if (messages.length === 0) {
      return;
    }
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
    await writeFile(
      path,
      serializeSessionFile(header, [...existing, ...newLines]),
      "utf8",
    );
  }
}