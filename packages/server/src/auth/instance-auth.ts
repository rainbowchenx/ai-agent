import { timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

export const INSTANCE_TOKEN_HEADER = "authorization";

export function tokensEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

export function readBearerToken(
  authorization: string | undefined,
): string | undefined {
  if (!authorization) {
    return undefined;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1];
}

export function readRequestToken(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization;
  const fromHeader = readBearerToken(
    Array.isArray(header) ? header[0] : header,
  );
  if (fromHeader) {
    return fromHeader;
  }
  const url = request.url ?? "";
  const queryIndex = url.indexOf("?");
  if (queryIndex < 0) {
    return undefined;
  }
  const params = new URLSearchParams(url.slice(queryIndex + 1));
  const token = params.get("token")?.trim();
  return token || undefined;
}

export function isPublicPath(url: string): boolean {
  const path = url.split("?")[0] ?? url;
  return path === "/health";
}

export async function enforceInstanceAuth(
  request: FastifyRequest,
  reply: FastifyReply,
  token: string | undefined,
): Promise<void> {
  if (!token) {
    return;
  }
  if (request.method === "OPTIONS" || isPublicPath(request.url)) {
    return;
  }
  const provided = readRequestToken(request);
  if (!provided || !tokensEqual(provided, token)) {
    await reply.code(401).send({ error: "unauthorized" });
  }
}

export const ALLOWED_CORS_ORIGINS = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

export function isAllowedCorsOrigin(
  origin: string | undefined,
  options?: { allowOpaqueOrigin?: boolean },
): boolean {
  if (!origin) {
    return true;
  }
  if (origin === "null") {
    return Boolean(options?.allowOpaqueOrigin);
  }
  if (ALLOWED_CORS_ORIGINS.has(origin)) {
    return true;
  }
  return origin.startsWith("file://");
}
