import { describe, expect, it } from "vitest";
import {
  isAllowedCorsOrigin,
  isPublicPath,
  readBearerToken,
  tokensEqual,
} from "./instance-auth.js";

describe("instance auth helpers", () => {
  it("compares tokens in constant time and rejects length mismatch", () => {
    expect(tokensEqual("abc", "abc")).toBe(true);
    expect(tokensEqual("abc", "abd")).toBe(false);
    expect(tokensEqual("abc", "abcd")).toBe(false);
  });

  it("reads a bearer token", () => {
    expect(readBearerToken("Bearer secret")).toBe("secret");
    expect(readBearerToken("Basic secret")).toBeUndefined();
  });

  it("keeps health public and restricts CORS origins", () => {
    expect(isPublicPath("/health")).toBe(true);
    expect(isPublicPath("/health?x=1")).toBe(true);
    expect(isPublicPath("/sessions")).toBe(false);
    expect(isAllowedCorsOrigin("http://localhost:5173")).toBe(true);
    expect(isAllowedCorsOrigin("https://evil.example")).toBe(false);
    expect(isAllowedCorsOrigin(undefined)).toBe(true);
    expect(isAllowedCorsOrigin("null")).toBe(false);
    expect(isAllowedCorsOrigin("null", { allowOpaqueOrigin: true })).toBe(true);
  });
});
