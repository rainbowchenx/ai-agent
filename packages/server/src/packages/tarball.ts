import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const BLOCK = 512;
export const MAX_TARBALL_BYTES = 20 * 1024 * 1024;

export async function extractNpmTarball(
  archive: Buffer,
  destDir: string,
): Promise<string> {
  if (archive.byteLength > MAX_TARBALL_BYTES) {
    throw new Error("tarball exceeds 20 MiB");
  }
  const tar = gunzipSync(archive);
  await mkdir(destDir, { recursive: true });
  let offset = 0;
  let longName: string | undefined;
  let paxPath: string | undefined;

  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    offset += BLOCK;
    if (header.every((byte) => byte === 0)) {
      break;
    }
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] ?? 0);
    const rawName = paxPath ?? longName ?? readTarName(header);
    longName = undefined;
    paxPath = undefined;
    const data = tar.subarray(offset, offset + size);
    offset += Math.ceil(size / BLOCK) * BLOCK;

    if (type === "L") {
      longName = data.toString("utf8").replace(/\0.*$/, "").trim();
      continue;
    }
    if (type === "x" || type === "g") {
      paxPath = readPaxPath(data.toString("utf8")) ?? paxPath;
      continue;
    }

    const relative = normalizeTarPath(rawName);
    if (!relative) {
      continue;
    }
    const target = path.resolve(destDir, relative);
    if (!isInside(destDir, target)) {
      throw new Error(`tarball path escapes destination: ${rawName}`);
    }
    if (type === "5" || rawName.endsWith("/")) {
      await mkdir(target, { recursive: true });
      continue;
    }
    if (type === "0" || type === "\0" || type === "") {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, data);
    }
  }

  return resolvePackageRoot(destDir);
}

export function createTarGz(
  files: Record<string, string>,
  prefix = "package/",
): Buffer {
  const chunks: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const body = Buffer.from(content, "utf8");
    chunks.push(ustarHeader(`${prefix}${name}`, body.length, "0"));
    chunks.push(body);
    const pad = (BLOCK - (body.length % BLOCK)) % BLOCK;
    if (pad > 0) {
      chunks.push(Buffer.alloc(pad));
    }
  }
  chunks.push(Buffer.alloc(BLOCK * 2));
  return gzipSync(Buffer.concat(chunks));
}

async function resolvePackageRoot(destDir: string): Promise<string> {
  const nested = path.join(destDir, "package");
  try {
    const { stat } = await import("node:fs/promises");
    const info = await stat(path.join(nested, "package.json"));
    if (info.isFile()) {
      return nested;
    }
  } catch {
    // fall through
  }
  return destDir;
}

function readTarName(header: Buffer): string {
  const name = readString(header, 0, 100);
  const prefix = readString(header, 345, 155);
  return prefix ? `${prefix}/${name}` : name;
}

function readString(buffer: Buffer, start: number, length: number): string {
  return buffer
    .subarray(start, start + length)
    .toString("utf8")
    .replace(/\0.*$/, "")
    .trim();
}

function readOctal(buffer: Buffer, start: number, length: number): number {
  const raw = readString(buffer, start, length).replace(/\0/g, "").trim();
  if (!raw) {
    return 0;
  }
  return Number.parseInt(raw, 8) || 0;
}

function readPaxPath(text: string): string | undefined {
  for (const line of text.split("\n")) {
    const match = line.match(/^\d+ path=(.*)$/);
    if (match?.[1]) {
      return match[1];
    }
  }
  return undefined;
}

function normalizeTarPath(name: string): string | null {
  const trimmed = name.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!trimmed || trimmed === "." || trimmed === "./") {
    return null;
  }
  if (path.isAbsolute(trimmed) || trimmed.startsWith("/") || /^[a-zA-Z]:/.test(trimmed)) {
    throw new Error(`tarball path escapes destination: ${name}`);
  }
  const parts = trimmed.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === "..")) {
    throw new Error(`tarball path escapes destination: ${name}`);
  }
  return parts.join("/");
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function ustarHeader(name: string, size: number, type: string): Buffer {
  const header = Buffer.alloc(BLOCK);
  header.write(name.slice(0, 100), 0, "utf8");
  header.write("0000644\0", 100, "utf8");
  header.write("0000000\0", 108, "utf8");
  header.write("0000000\0", 116, "utf8");
  header.write(`${size.toString(8).padStart(11, "0")}\0`, 124, "utf8");
  header.write("00000000000\0", 136, "utf8");
  header.write(type, 156, "utf8");
  header.write("ustar\0", 257, "utf8");
  header.write("00", 263, "utf8");
  let checksum = 0;
  for (let i = 0; i < BLOCK; i += 1) {
    checksum += i >= 148 && i < 156 ? 32 : header[i] ?? 0;
  }
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, "utf8");
  return header;
}
