import { describe, expect, it } from "vitest";
import { evaluatePermission } from "./permission-gate.js";

describe("evaluatePermission", () => {
  it("keeps default mode auto-allow for the legacy runner", async () => {
    await expect(
      evaluatePermission({
        policy: { mode: "default", allowlist: [] },
        toolName: "http_fetch",
        arguments: { url: "https://example.com" },
      }),
    ).resolves.toMatchObject({ allow: true });
  });
});
