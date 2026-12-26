// packages/server/src/pi/node-version.test.ts
import { describe, expect, it } from "vitest";
import { assertNodeVersion } from "./node-version.js";

describe("assertNodeVersion", () => {
  it("accepts 22.19.0", () => {
    expect(() => assertNodeVersion("22.19.0")).not.toThrow();
  });
  it("rejects 22.18.0", () => {
    expect(() => assertNodeVersion("22.18.0")).toThrow(/22\.19/);
  });
});