import { describe, expect, it } from "vitest";
import { permissionGrantKey } from "./grant-key.js";

describe("permissionGrantKey", () => {
  it("scopes read_file grants to the workspace", () => {
    expect(
      permissionGrantKey({
        toolName: "read_file",
        arguments: { path: "a.txt" },
        workspaceRoot: "/repo",
      }),
    ).toBe("read_file:/repo");
  });

  it("scopes http_fetch grants to origin and method", () => {
    expect(
      permissionGrantKey({
        toolName: "http_fetch",
        arguments: { url: "https://example.com/a", method: "post" },
      }),
    ).toBe("http_fetch:https://example.com:POST");
  });
});
