import { lookup as dnsLookup } from "node:dns";
import { lookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";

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
  const mapped = unwrapMappedIpv4(address);
  if (mapped) {
    return isPrivateIpv4(mapped);
  }
  if (isIP(address) === 4) {
    return isPrivateIpv4(address);
  }
  if (isIP(address) === 6) {
    return isPrivateIpv6(address);
  }
  return true;
}

export function createPolicyLookup(
  url: URL,
  allowHosts: string[],
): LookupFunction {
  const hostAllowed = isHostAllowed(url, allowHosts);
  return (hostname, options, callback) => {
    const lookupOptions =
      typeof options === "number"
        ? { family: options, all: true as const, verbatim: true }
        : { ...options, all: true as const, verbatim: true };
    dnsLookup(hostname, lookupOptions, (error, addresses) => {
      if (error) {
        callback(error, "", 4);
        return;
      }
      const records = Array.isArray(addresses) ? addresses : [];
      if (
        !hostAllowed &&
        records.some((record) => isPrivateAddress(record.address))
      ) {
        const denied = new Error(
          `http_fetch: private or loopback target is not allowed: ${url.host}`,
        ) as NodeJS.ErrnoException;
        denied.code = "EACCES";
        callback(denied, "", 4);
        return;
      }
      const wantsAll =
        typeof options === "object" &&
        options !== null &&
        "all" in options &&
        Boolean(options.all);
      if (wantsAll) {
        callback(null, records);
        return;
      }
      const first = records[0];
      if (!first) {
        callback(
          new Error("http_fetch: DNS lookup returned no addresses") as NodeJS.ErrnoException,
          "",
          4,
        );
        return;
      }
      callback(null, first.address, first.family);
    });
  };
}

function unwrapMappedIpv4(address: string): string | undefined {
  const normalized = address.toLowerCase();
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(normalized);
  if (dotted?.[1]) {
    return dotted[1];
  }
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (!hex?.[1] || !hex[2]) {
    return undefined;
  }
  const hi = Number.parseInt(hex[1], 16);
  const lo = Number.parseInt(hex[2], 16);
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) {
    return undefined;
  }
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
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
