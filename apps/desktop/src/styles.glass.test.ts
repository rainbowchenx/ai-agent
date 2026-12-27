import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "styles.css"),
  "utf8",
);

describe("apple glass styles", () => {
  it("defines shared glass tokens", () => {
    for (const token of [
      "--glass-blur",
      "--glass-saturate",
      "--glass-bg",
      "--glass-bg-strong",
      "--glass-border",
      "--glass-highlight",
      "--glass-shadow",
      "--glass-sheen",
      "--glass-radius",
      "--ambient-field",
      "--ambient-floor",
      "--content-bg",
      "--window-fallback-bg",
      "--menu-bg",
      "--menu-item-hover",
      "--menu-item-active",
      "--ease-out",
      "--motion-fast",
      "--motion-base",
      "--motion-slow",
    ]) {
      expect(css).toContain(token);
    }
  });

  it("defines apple-style motion for views, dialogs, and menus", () => {
    expect(css).toContain("@keyframes view-enter");
    expect(css).toContain("@keyframes dialog-enter");
    expect(css).toContain("@keyframes menu-enter");
    expect(css).toContain("prefers-reduced-motion: reduce");
  });

  it("styles custom glass menus instead of native dropdown popups", () => {
    expect(css).toContain(".glass-select-menu");
    expect(css).toContain(".glass-select-option");
  });

  it("paints an ambient field and floating glass panes", () => {
    expect(css).toContain("background-image: var(--ambient-field)");
    expect(css).toContain("var(--glass-sheen)");
    expect(css).toContain("var(--glass-lens)");
    expect(css).toContain("padding: 10px");
    expect(css).toContain("border-radius: var(--glass-radius)");
  });

  it("falls back to solid window chrome when material is none", () => {
    expect(css).toContain('html[data-window-material="none"]');
    expect(css).toContain("--window-fallback-bg");
  });

  it("disables blur when the user prefers reduced transparency", () => {
    expect(css).toContain("prefers-reduced-transparency: reduce");
    expect(css).toContain("backdrop-filter: none");
  });

  it("defines liquid glass tokens for navigation and controls", () => {
    expect(css).toContain("--glass-blur: 36px");
    expect(css).toContain("--glass-saturate: 190%");
    expect(css).toContain("--glass-lens:");
  });

  it("keeps an unprefixed tokenized backdrop-filter for Chromium", () => {
    expect(css).toContain(
      "backdrop-filter: saturate(var(--glass-saturate)) blur(var(--glass-blur))",
    );
    expect(css).not.toContain("backdrop-filter: saturate(180%) blur(28px)");
  });

  it("keeps content surfaces on the solid content material", () => {
    expect(css).toContain("[data-composer-input]");
    expect(css).toMatch(
      /\[data-composer-input\][\s\S]*background: var\(--content-bg\)/,
    );
    expect(css).toMatch(
      /\[data-message-kind="assistant"\] > div[\s\S]*background: var\(--content-bg\)/,
    );
    expect(css).toMatch(
      /\.section-card,[\s\S]*background-color: var\(--content-bg\)/,
    );
  });
});
