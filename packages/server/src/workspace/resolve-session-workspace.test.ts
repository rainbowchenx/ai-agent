import { mkdtemp, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveSessionWorkspace } from "./resolve-session-workspace.js";
import { WorkspaceTrustStore } from "./workspace-trust.js";

describe("resolveSessionWorkspace", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("asks the user to rebind after the trusted directory moves", async () => {
    dir = await mkdtemp(join(tmpdir(), "ws-move-"));
    const workspace = join(dir, "project");
    await mkdir(workspace);
    await writeFile(join(workspace, "old.md"), "ok", "utf8");
    const trust = new WorkspaceTrustStore(join(dir, "workspaces.json"));
    await trust.trust(workspace);
    await rename(workspace, join(dir, "project-moved"));

    await expect(
      resolveSessionWorkspace({
        session: {
          id: "s1",
          createdAt: new Date(),
          updatedAt: new Date(),
          workspaceRoot: workspace,
        },
        fallbackRoot: dir,
        requireTrust: true,
        trust,
      }),
    ).rejects.toThrow(/移动或不存在/);
  });
});
