import type { ResourceLimits } from "@agent2026/shared";
import { assertAllowedHttpTarget } from "./http-target.js";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type LimitedFetchResult = {
  url: string;
  status: number;
  statusText: string;
  headers: Headers;
  body: string;
  truncated: boolean;
};

export async function limitedFetch(input: {
  url: URL;
  method: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxChars: number;
  limits: ResourceLimits;
  signal?: AbortSignal;
}): Promise<LimitedFetchResult> {
  const timeoutMs = clamp(
    input.timeoutMs,
    1,
    input.limits.http.maxTimeoutMs,
  );
  const maxChars = clamp(
    input.maxChars,
    1,
    input.limits.http.maxResponseBytes,
  );
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  input.signal?.addEventListener("abort", onAbort);

  try {
    let current = input.url;
    let method = input.method;
    let body = input.body;
    for (let hop = 0; hop <= input.limits.http.maxRedirects; hop += 1) {
      await assertAllowedHttpTarget(current, input.limits.http.allowHosts);
      const response = await fetch(current.toString(), {
        method,
        headers: input.headers,
        body,
        redirect: "manual",
        signal: controller.signal,
      });
      if (!REDIRECT_STATUSES.has(response.status)) {
        const streamed = await readLimitedBody(
          response,
          input.limits.http.maxResponseBytes,
          maxChars,
        );
        return {
          url: current.toString(),
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
          body: streamed.body,
          truncated: streamed.truncated,
        };
      }
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) {
        throw new Error("http_fetch: redirect missing Location");
      }
      if (hop === input.limits.http.maxRedirects) {
        throw new Error("http_fetch: too many redirects");
      }
      current = new URL(location, current);
      if (response.status === 303 || method === "GET" || method === "HEAD") {
        method = "GET";
        body = undefined;
      }
    }
    throw new Error("http_fetch: too many redirects");
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      if (input.signal?.aborted) {
        throw error;
      }
      throw new Error(`http_fetch: request timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", onAbort);
  }
}

async function readLimitedBody(
  response: Response,
  maxBytes: number,
  maxChars: number,
): Promise<{ body: string; truncated: boolean }> {
  if (!response.body) {
    const text = await response.text();
    const truncated = text.length > maxChars;
    return {
      body: truncated ? text.slice(0, maxChars) : text,
      truncated,
    };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      const remaining = maxBytes - received;
      if (value.byteLength > remaining) {
        chunks.push(value.slice(0, Math.max(remaining, 0)));
        received = maxBytes;
        truncated = true;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      received += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const text = new TextDecoder("utf-8").decode(concat(chunks));
  if (text.length > maxChars) {
    return { body: text.slice(0, maxChars), truncated: true };
  }
  return { body: text, truncated };
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}
