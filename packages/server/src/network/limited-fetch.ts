import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";
import type { ResourceLimits } from "@agent2026/shared";
import {
  assertAllowedHttpTarget,
  createPolicyLookup,
} from "./http-target.js";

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
      const response = await requestPinned({
        url: current,
        method,
        headers: input.headers,
        body,
        allowHosts: input.limits.http.allowHosts,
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
      response.body?.destroy();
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
    if (
      error instanceof Error &&
      (error.name === "AbortError" || error.message.includes("aborted"))
    ) {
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

type PinnedResponse = {
  status: number;
  statusText: string;
  headers: Headers;
  body: IncomingMessage;
};

function requestPinned(input: {
  url: URL;
  method: string;
  headers?: Record<string, string>;
  body?: string;
  allowHosts: string[];
  signal: AbortSignal;
}): Promise<PinnedResponse> {
  const requestFn = input.url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = requestFn(
      input.url,
      {
        method: input.method,
        headers: input.headers,
        lookup: createPolicyLookup(input.url, input.allowHosts),
        signal: input.signal,
      },
      (res) => {
        resolve({
          status: res.statusCode ?? 0,
          statusText: res.statusMessage ?? "",
          headers: headersFromIncoming(res),
          body: res,
        });
      },
    );
    req.on("error", reject);
    if (input.body !== undefined && input.method !== "GET" && input.method !== "HEAD") {
      req.write(input.body);
    }
    req.end();
  });
}

function headersFromIncoming(response: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(response.headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
      continue;
    }
    headers.set(key, value);
  }
  return headers;
}

async function readLimitedBody(
  response: PinnedResponse,
  maxBytes: number,
  maxChars: number,
): Promise<{ body: string; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let received = 0;
  let truncated = false;
  try {
    for await (const chunk of response.body) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const remaining = maxBytes - received;
      if (buffer.byteLength > remaining) {
        chunks.push(buffer.subarray(0, Math.max(remaining, 0)));
        received = maxBytes;
        truncated = true;
        response.body.destroy();
        break;
      }
      chunks.push(buffer);
      received += buffer.byteLength;
    }
  } catch (error) {
    if (!truncated) {
      throw error;
    }
  }
  const text = new TextDecoder("utf-8").decode(Buffer.concat(chunks));
  if (text.length > maxChars) {
    return { body: text.slice(0, maxChars), truncated: true };
  }
  return { body: text, truncated };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}
