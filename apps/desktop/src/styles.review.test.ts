import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "styles.css"),
  "utf8",
);

describe("design review fixes", () => {
  it("uses recommended grouped backgrounds instead of a blue floor", () => {
    expect(css).toContain("--ambient-floor: #f2f2f7");
    expect(css).toContain("--ambient-floor: #000000");
    expect(css).not.toContain("#e7edf6");
    expect(css).not.toContain("rgba(186, 214, 255");
    expect(css).not.toContain("rgba(214, 226, 255");
    expect(css).not.toContain("rgba(72, 112, 196");
  });

  it("uses computed fills so white button text reaches 4.5:1", () => {
    expect(css).toContain("--primary: #0071ec");
    expect(css).toContain("--destructive: #de332a");
    expect(css).toContain("--success-text: #008932");
  });

  it("keeps content panes off the glass material", () => {
    expect(css).toMatch(
      /\.panel\[data-chat-pane\][\s\S]*background-color: var\(--content-bg\)/,
    );
    expect(css).toMatch(
      /\.panel\[data-chat-pane\][\s\S]*backdrop-filter: none/,
    );
    expect(css).toMatch(/\.metric-card[\s\S]*backdrop-filter: none/);
    expect(css).toMatch(/\.permission-card[\s\S]*backdrop-filter: none/);
  });

  it("shows a keyboard focus ring on controls", () => {
    expect(css).toMatch(
      /button:focus-visible[\s\S]*outline: 2px solid var\(--ring\)/,
    );
  });

  it("gives session actions the desktop default hit size", () => {
    expect(css).toMatch(
      /\.session-row-action \{\r?\n(?:.*\r?\n)*?  width: 28px;\r?\n  height: 28px;/,
    );
  });
});
