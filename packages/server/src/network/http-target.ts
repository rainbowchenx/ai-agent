import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export async function assertAllowedHttpTarget(
  url: URL,
  allowHosts: string[],
): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("http_fetch: only http and https URLs are allowed");
  }
  if (isHostAllowed(url, allowHosts)) {
    return;
  }
  const addresses = await resolveAddresses(url.hostname);
  if (addresses.some((address) => isPrivateAddress(address))) {
    throw new Error(
      `http_fetch: private or loopback target is not allowed: ${url.host}`,
    );
  }
}

export function isHostAllowed(url: URL, allowHosts: string[]): boolean {
  const host = stripBrackets(url.hostname).toLowerCase();
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return allowHosts.some((entry) => {
    const normalized = entry.trim().toLowerCase();
    return normalized === host || normalized === `${host}:${port}`;
  });
}

async function resolveAddresses(hostname: string): Promise<string[]> {
  const host = stripBrackets(hostname);
  if (isIP(host)) {
    return [host];
  }
  const records = await lookup(host, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

function stripBrackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
}

export function isPrivateAddress(address: string): boolean {
  const mapped = address.toLowerCase().startsWith("::ffff:")
    ? address.slice(7)
    : address;
  if (isIP(mapped) === 4) {
    return isPrivateIpv4(mapped);
  }
  if (isIP(address) === 6) {
    return isPrivateIpv6(address);
  }
  return true;
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map((part) => Number(part));
  const [a, b] = parts;
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127 || a >= 224) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  return false;
}

function isPrivateIpv6(address: string): boolean {
  const normalized = address.toLowerCase();
  return (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe80:")
  );
}
