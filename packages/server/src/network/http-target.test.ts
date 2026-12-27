import { describe, expect, it } from "vitest";
import { assertAllowedHttpTarget } from "./http-target.js";

describe("assertAllowedHttpTarget", () => {
  it("allows public https hosts", async () => {
    await expect(
      assertAllowedHttpTarget(new URL("https://1.1.1.1/path"), []),
    ).resolves.toBeUndefined();
  });

  it("rejects loopback unless the host is explicitly allowed", async () => {
    await expect(
      assertAllowedHttpTarget(new URL("http://127.0.0.1:11434/v1"), []),
    ).rejects.toThrow(/private|loopback|not allowed/i);

    await expect(
      assertAllowedHttpTarget(new URL("http://127.0.0.1:11434/v1"), [
        "127.0.0.1:11434",
      ]),
    ).resolves.toBeUndefined();
  });

  it("rejects metadata and rfc1918 addresses", async () => {
    await expect(
      assertAllowedHttpTarget(new URL("http://169.254.169.254/latest"), []),
    ).rejects.toThrow(/private|not allowed/i);
    await expect(
      assertAllowedHttpTarget(new URL("http://192.168.1.8/status"), []),
    ).rejects.toThrow(/private|not allowed/i);
  });

  it("rejects IPv4-mapped IPv6 loopback and private addresses", async () => {
    await expect(
      assertAllowedHttpTarget(new URL("http://[::ffff:127.0.0.1]/"), []),
    ).rejects.toThrow(/private|loopback|not allowed/i);
    await expect(
      assertAllowedHttpTarget(new URL("http://[::ffff:192.168.0.1]/"), []),
    ).rejects.toThrow(/private|not allowed/i);
    await expect(
      assertAllowedHttpTarget(new URL("http://[::ffff:169.254.169.254]/"), []),
    ).rejects.toThrow(/private|not allowed/i);
  });
});
