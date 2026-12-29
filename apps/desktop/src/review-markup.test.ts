import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = dirname(fileURLToPath(import.meta.url));

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

describe("design review markup", () => {
  it("defaults appearance to the system setting", () => {
    const store = read("stores/ui-store.ts");
    const app = read("App.tsx");
    const main = readFileSync(
      join(root, "../electron/main/index.ts"),
      "utf8",
    );
    expect(store).toContain('theme: "system"');
    expect(store).toContain(': "system"');
    expect(app).toContain("appearance: theme");
    expect(main).toContain('nativeTheme.themeSource = "system"');
  });

  it("keeps the smoke status token and shows a Chinese label", () => {
    const pane = read("components/chat/chat-pane.tsx");
    expect(pane).toContain("runStatusLabel");
    expect(pane).toContain("· {status}");
    expect(pane).not.toContain("<Glass");
  });

  it("hides raw session ids and exposes row actions without hover", () => {
    const list = read("components/chat/session-list.tsx");
    expect(list).not.toContain("session-item-id");
    expect(list).toContain("data-session-id");
    expect(list).toContain("onContextMenu");
    expect(list).toContain("data-session-menu");
    // A fixed menu inside the blurred panel would be offset and clipped.
    expect(list).toContain("createPortal(");
  });

  it("lets people hide the sidebar and drops the empty user menu", () => {
    const shell = read("components/layout/app-shell.tsx");
    const workbench = read("components/chat/workbench.tsx");
    expect(shell).toContain("data-sidebar-toggle");
    expect(workbench).not.toContain('aria-label="用户菜单"');
    expect(workbench).toContain("data-thinking-level");
    expect(workbench).not.toContain("metric-strip");
  });

  it("uses semantic colors in settings controls", () => {
    const settings = read("components/settings/settings-primitives.tsx");
    expect(settings).not.toContain("bg-black");
    expect(settings).not.toContain("#f5f5f7");
    expect(settings).not.toContain("#3a3a3c");
    expect(settings).toContain("var(--content-bg)");
    expect(settings).toContain("var(--foreground)");
  });

  it("installs an application menu for workbench commands", () => {
    const main = readFileSync(
      join(root, "../electron/main/index.ts"),
      "utf8",
    );
    const menu = readFileSync(
      join(root, "../electron/main/app-menu.ts"),
      "utf8",
    );
    const preload = readFileSync(
      join(root, "../electron/preload/index.ts"),
      "utf8",
    );
    expect(main).toContain("installAppMenu");
    expect(menu).toContain("setApplicationMenu");
    expect(menu).toContain("新建会话");
    expect(menu).toContain("设置");
    expect(preload).toContain("onMenuCommand");
  });
});
