import { describe, expect, it, vi } from "vitest";
import type { ToolPort } from "@agent2026/core";
import {
  assertVikingUri,
  createMemoryBrowser,
} from "./browse-openviking.js";
import { MEMORY_ROOT_URI } from "./constants.js";

function mockPort(execute: ToolPort["execute"]): ToolPort {
  return { list: () => [], execute };
}

const readyDeps = (port?: ToolPort) => ({
  getOpenVikingStatus: () =>
    ({ status: "ready", enabled: true }) as const,
  getOpenVikingPort: () => port,
});

describe("assertVikingUri", () => {
  it("accepts viking uris", () => {
    expect(assertVikingUri("viking://~/memories/a.md")).toBe(
      "viking://~/memories/a.md",
    );
  });
  it("rejects non-viking and .. segments", () => {
    expect(() => assertVikingUri("http://x")).toThrow(/invalid_uri/);
    expect(() => assertVikingUri("viking://~/memories/../x")).toThrow(
      /invalid_uri/,
    );
  });
});

describe("createMemoryBrowser list/read", () => {
  it("returns 503 when not ready", async () => {
    const b = createMemoryBrowser({
      getOpenVikingStatus: () => ({ status: "stopped", enabled: false }),
      getOpenVikingPort: () => undefined,
    });
    const r = await b.listTree();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(503);
  });

  it("lists via openviking__list and never calls write", async () => {
    const execute = vi.fn(async (name: string) => {
      if (name === "openviking__list") {
        return JSON.stringify([
          { uri: "viking://~/memories/agent2026", name: "agent2026", kind: "dir" },
        ]);
      }
      throw new Error(`unexpected ${name}`);
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.listTree();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.view.uri).toBe(MEMORY_ROOT_URI);
      expect(r.view.nodes[0]?.name).toBe("agent2026");
      expect(r.view.nodes[0]?.kind).toBe("dir");
    }
    expect(execute.mock.calls.map((c) => c[0])).toEqual(["openviking__list"]);
  });

  it("falls back to openviking__ls when list throws", async () => {
    const execute = vi.fn(async (name: string) => {
      if (name === "openviking__list") throw new Error("no list");
      if (name === "openviking__ls") {
        return "- viking://~/memories/agent2026/\n- viking://~/memories/x.md\n";
      }
      throw new Error(`unexpected ${name}`);
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.listTree();
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.view.nodes.length).toBeGreaterThanOrEqual(1);
  });

  it("reads via openviking__read", async () => {
    const uri = "viking://~/memories/agent2026/a.md";
    const execute = vi.fn(async (name: string, args: Record<string, unknown>) => {
      expect(name).toBe("openviking__read");
      expect(args.uri).toBe(uri);
      return "---\nkind: preference\n---\n## do\npnpm\n";
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.readItem(uri);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.view.content).toContain("pnpm");
  });
});

describe("search + forget", () => {
  it("uses find then search fallback", async () => {
    const execute = vi.fn(async (name: string) => {
      if (name === "openviking__find") return "";
      if (name === "openviking__search") {
        return "- viking://~/memories/agent2026/a.md: prefer pnpm\n";
      }
      throw new Error(name);
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.search("pnpm");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.view.source).toBe("search");
      expect(r.view.hits[0]?.uri).toContain("a.md");
    }
  });

  it("forget calls openviking__forget only", async () => {
    const uri = "viking://~/memories/agent2026/a.md";
    const execute = vi.fn(async (name: string, args: Record<string, unknown>) => {
      expect(name).toBe("openviking__forget");
      expect(args.uri).toBe(uri);
      return "ok";
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.forget(uri);
    expect(r.ok).toBe(true);
  });

  it("forget treats error text response as 502", async () => {
    const uri = "viking://~/memories/agent2026/a.md";
    const execute = vi.fn(async (name: string) => {
      if (name === "openviking__forget") return "Error: not found";
      throw new Error(`unexpected ${name}`);
    });
    const b = createMemoryBrowser(readyDeps(mockPort(execute)));
    const r = await b.forget(uri);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(502);
      expect(r.reason).toBe("Error: not found");
    }
  });

  it("rejects write tool even if port exposes it", async () => {
    const execute = vi.fn(async (name: string) => {
      if (name === "openviking__find") return "";
      if (name === "openviking__search") return "";
      if (name === "openviking__forget") return "ok";
      if (name === "openviking__write") return "written";
      if (name === "openviking__remember") return "remembered";
      throw new Error(`unexpected ${name}`);
    });
    const port: ToolPort = {
      list: () => [
        { name: "openviking__write" },
        { name: "openviking__remember" },
        { name: "openviking__find" },
        { name: "openviking__search" },
        { name: "openviking__forget" },
      ],
      execute,
    };
    const b = createMemoryBrowser(readyDeps(port));
    await b.search("x");
    await b.forget("viking://~/memories/agent2026/a.md");
    const names = execute.mock.calls.map((c) => c[0] as string);
    expect(names.length).toBeGreaterThan(0);
    expect(
      names.every(
        (n) => !n.endsWith("__write") && !n.endsWith("__remember"),
      ),
    ).toBe(true);
  });
});
