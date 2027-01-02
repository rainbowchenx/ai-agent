import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadPackageExtensions } from "./extension-loader.js";

describe("loadPackageExtensions", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("loads a tool and a command from a TypeScript extension", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-ext-load-"));
    await writeFile(
      join(dir, "index.ts"),
      `
      import { defineTool } from "@earendil-works/pi-coding-agent";
      export default function (pi) {
        pi.registerTool(defineTool({
          name: "hello",
          label: "Hello",
          description: "Greet someone",
          parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
          async execute(_id, params) {
            return { content: [{ type: "text", text: "Hello " + params.name }], details: {} };
          },
        }));
        pi.registerCommand("hello", {
          description: "Say hello",
          handler: async (args, ctx) => {
            ctx.ui.notify("Hello " + (args || "world"), "info");
          },
        });
      }
      `,
    );

    const loaded = await loadPackageExtensions({
      packageDir: dir,
      packageName: "hello-ext",
      entries: [join(dir, "index.ts")],
      host: { confirm: async () => true },
    });
    expect(loaded.tools.map((item) => item.name)).toEqual(["hello"]);
    expect(loaded.commands.map((item) => item.name)).toEqual(["hello"]);
    const ran = await loaded.commands[0]!.run("Ada", { sessionId: "s1" });
    expect(ran.notices.join(" ")).toContain("Hello Ada");
    const result = await loaded.tools[0]!.execute(
      "call-1",
      { name: "Ada" },
      undefined,
    );
    expect(result.content[0]).toMatchObject({ type: "text", text: "Hello Ada" });
  });

  it("loads an extension that imports Pi TUI helpers", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-ext-tui-"));
    await writeFile(
      join(dir, "index.ts"),
      `
      import { Text } from "@earendil-works/pi-tui";
      export default function (pi) {
        pi.registerCommand("hello", {
          description: "Say hello",
          handler: async (_args, ctx) => {
            ctx.ui.notify(new Text("Hello TUI").text || "Hello TUI", "info");
          },
        });
      }
      `,
    );
    const loaded = await loadPackageExtensions({
      packageDir: dir,
      packageName: "tui-ext",
      entries: [join(dir, "index.ts")],
      host: { confirm: async () => true },
    });
    expect(loaded.commands.map((item) => item.name)).toEqual(["hello"]);
  });

  it("loads an extension that imports common Pi helpers", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-ext-helpers-"));
    await writeFile(
      join(dir, "index.ts"),
      `
      import { getAgentDir, SessionManager } from "@earendil-works/pi-coding-agent";
      import { Box, Spacer, Key } from "@earendil-works/pi-tui";
      export default function (pi) {
        pi.registerCommand("hello", {
          description: "Say hello",
          handler: async (_args, ctx) => {
            const box = new Box();
            ctx.ui.notify(
              [typeof getAgentDir, typeof SessionManager, box ? "box" : "none", typeof Spacer, typeof Key].join(","),
              "info",
            );
          },
        });
      }
      `,
    );
    const loaded = await loadPackageExtensions({
      packageDir: dir,
      packageName: "helper-ext",
      entries: [join(dir, "index.ts")],
      host: { confirm: async () => true },
    });
    expect(loaded.warnings.join(" ")).not.toMatch(/加载失败/);
    expect(loaded.commands.map((item) => item.name)).toEqual(["hello"]);
    const ran = await loaded.commands[0]!.run("", { sessionId: "s1" });
    expect(ran.notices.join(" ")).toContain("box");
  });

  it("loads an extension that imports unknown Pi helpers and extra API methods", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-ext-unknown-"));
    await writeFile(
      join(dir, "index.ts"),
      `
      import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
      import { UnknownWidget } from "@earendil-works/pi-tui";
      export default function (pi) {
        pi.registerCommand("hello", {
          description: "Say hello",
          handler: async (_args, ctx) => {
            const widget = new UnknownWidget();
            pi.sendUserMessage("noop");
            ctx.ui.notify(
              [typeof withFileMutationQueue, widget ? "widget" : "none", ctx.cwd ? "cwd" : "nocwd"].join(","),
              "info",
            );
          },
        });
      }
      `,
    );
    const loaded = await loadPackageExtensions({
      packageDir: dir,
      packageName: "unknown-ext",
      entries: [join(dir, "index.ts")],
      host: { confirm: async () => true },
    });
    expect(loaded.warnings.join(" ")).not.toMatch(/加载失败/);
    expect(loaded.commands.map((item) => item.name)).toEqual(["hello"]);
    const ran = await loaded.commands[0]!.run("", { sessionId: "s1" });
    expect(ran.notices.join(" ")).toContain("widget");
    expect(ran.notices.join(" ")).toContain("cwd");
  });

  it("keeps a throwing extension from escaping as an install failure", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-ext-fail-"));
    await writeFile(
      join(dir, "index.ts"),
      `export default function () { throw new Error("boom"); }\n`,
    );
    const loaded = await loadPackageExtensions({
      packageDir: dir,
      packageName: "bad-ext",
      entries: [join(dir, "index.ts")],
      host: { confirm: async () => false },
    });
    expect(loaded.tools).toEqual([]);
    expect(loaded.commands).toEqual([]);
    expect(loaded.warnings.join(" ")).toMatch(/boom|加载/);
  });
});
