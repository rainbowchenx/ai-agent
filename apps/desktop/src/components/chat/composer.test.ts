import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "composer.tsx"),
  "utf8",
);

describe("composer runId window", () => {
  it("disables steer and follow-up until runId exists", () => {
    expect(source).toMatch(
      /data-composer-send\s+disabled=\{!canSend\(\) \|\| \(running && !runId\)\}/,
    );
    expect(source).toMatch(
      /data-composer-follow-up\s+disabled=\{!canSend\(\) \|\| !runId\}/,
    );
  });

  it("exposes a continue button that does not clear the draft", () => {
    expect(source).toContain("data-continue-run");
    expect(source).not.toMatch(/sendContinue\(\);\s*clearComposer\(\);/);
  });

  it("exposes a compact button that does not clear the draft", () => {
    expect(source).toContain("data-compact-context");
    expect(source).toContain("data-compact-hint");
    expect(source).toContain("canRunCompact");
    expect(source).not.toMatch(/compactCurrentSession\(\);\s*clearComposer\(\);/);
  });

  it("does not clear the draft before steer or follow-up is accepted", () => {
    expect(source).toMatch(/if\s*\(\s*running\s*&&\s*!runId\s*\)/);
    expect(source).not.toMatch(
      /sendMessage\(value, payloadImages\(\)\);\s*clearComposer\(\);/,
    );
    expect(source).not.toMatch(
      /sendFollowUp\(value, payloadImages\(\)\);\s*clearComposer\(\);/,
    );
  });

  it("sends on Enter only when the IME is not composing", () => {
    expect(source).toContain("shouldSendOnEnter");
  });

  it("exposes mention and slash suggestion popups", () => {
    expect(source).toContain("data-composer-suggest");
    expect(source).toContain("findAtMention");
    expect(source).toContain("findSlashQuery");
  });

  it("keeps attach and pick-file selectors on labeled icon buttons", () => {
    expect(source).toContain("data-composer-attach");
    expect(source).toContain("data-composer-pick-files");
    expect(source).toContain("data-stop-run");
    expect(source).toContain('aria-label="附图"');
    expect(source).toContain('aria-label="选文件"');
  });
});
