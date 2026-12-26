import { describe, expect, it } from "vitest";
import { resolveWorkspaceRoot } from "./workspace-root.js";

describe("resolveWorkspaceRoot", () => {
  it("prefers an explicit workspace root", () => {
    expect(
      resolveWorkspaceRoot({
        explicit: "/explicit",
        env: { WORKSPACE_ROOT: "/from-env" },
        cwd: "/cwd",
      }),
    ).toBe("/explicit");
  });

  it("uses WORKSPACE_ROOT when the server cwd is the package directory", () => {
    expect(
      resolveWorkspaceRoot({
        env: { WORKSPACE_ROOT: "D:\\codeOnly\\agent2026" },
        cwd: "D:\\codeOnly\\agent2026\\packages\\server",
      }),
    ).toBe("D:\\codeOnly\\agent2026");
  });

  it("falls back to cwd when no workspace root is configured", () => {
    expect(
      resolveWorkspaceRoot({
        env: {},
        cwd: "/cwd",
      }),
    ).toBe("/cwd");
  });
});
