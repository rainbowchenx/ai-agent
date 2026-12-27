import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isSensitiveFileName, WorkspaceTrustStore } from "./workspace-trust.js";

describe("WorkspaceTrustStore", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("trusts an existing directory by real path", async () => {
    dir = await mkdtemp(join(tmpdir(), "ws-trust-"));
    const workspace = join(dir, "project");
    await mkdir(workspace);
    const store = new WorkspaceTrustStore(join(dir, "workspaces.json"));
    const trusted = await store.trust(workspace);
    expect(await store.isTrusted(workspace)).toBe(true);
    expect(trusted.realPath.length).toBeGreaterThan(0);
    store.unbind(workspace);
    expect(await store.isTrusted(workspace)).toBe(false);
  });

  it("rejects a missing directory", async () => {
    dir = await mkdtemp(join(tmpdir(), "ws-trust-miss-"));
    const store = new WorkspaceTrustStore(join(dir, "workspaces.json"));
    await expect(store.trust(join(dir, "nope"))).rejects.toThrow(/目录/);
  });

  it("flags credential and env files as sensitive", () => {
    expect(isSensitiveFileName(".env")).toBe(true);
    expect(isSensitiveFileName("credentials.yaml")).toBe(true);
    expect(isSensitiveFileName("README.md")).toBe(false);
  });
});
