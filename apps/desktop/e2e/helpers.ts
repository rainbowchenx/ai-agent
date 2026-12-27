import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Locator,
  type Page,
} from "@playwright/test";

const desktopRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const electronPath = require("electron") as string;

export type LaunchedApp = {
  app: ElectronApplication;
  window: Page;
};

export async function launchWorkbench(): Promise<LaunchedApp> {
  const userDataDir = mkdtempSync(join(tmpdir(), "agent2026-e2e-"));
  const app = await electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, `--user-data-dir=${userDataDir}`],
    cwd: desktopRoot,
    timeout: 90_000,
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
    },
  });
  const window = await app.firstWindow();
  await window.waitForLoadState("domcontentloaded");
  await expect(window.locator("[data-workbench]")).toBeVisible();
  await expect(window.locator("[data-app-error]")).toHaveCount(0);
  await ensureTrustedWorkspace(window);
  return { app, window };
}

export async function getServerBaseUrl(window: Page): Promise<string> {
  return window.evaluate(() => window.agentDesktop.getServerBaseUrl());
}

export async function getServerAuth(window: Page): Promise<{
  baseUrl: string;
  token: string;
}> {
  return window.evaluate(() => window.agentDesktop.getServerAuth());
}

export async function ensureTrustedWorkspace(window: Page): Promise<void> {
  const auth = await getServerAuth(window);
  const headers = { Authorization: `Bearer ${auth.token}` };
  const viewRes = await fetch(`${auth.baseUrl}/workspace`, { headers });
  if (!viewRes.ok) {
    return;
  }
  const view = (await viewRes.json()) as {
    defaultPath?: string;
    trusted?: Array<{ path: string }>;
  };
  if ((view.trusted?.length ?? 0) > 0 || !view.defaultPath) {
    return;
  }
  await fetch(`${auth.baseUrl}/workspace/trust`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ path: view.defaultPath }),
  });
}

export async function restoreDefaultPermissions(window: Page): Promise<void> {
  const auth = await getServerAuth(window);
  const headers = { Authorization: `Bearer ${auth.token}` };
  const response = await fetch(`${auth.baseUrl}/config`, { headers });
  if (!response.ok) {
    return;
  }
  const config = (await response.json()) as {
    permissions?: { mode?: string; allowlist?: string[] };
  };
  if (config.permissions?.mode === "default") {
    return;
  }
  await fetch(`${auth.baseUrl}/config`, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      ...config,
      permissions: { mode: "default", allowlist: config.permissions?.allowlist ?? [] },
    }),
  });
}

export async function closeTracePanel(window: Page): Promise<void> {
  const close = window.locator("[data-trace-close]");
  if (await close.isVisible()) {
    await close.click();
    await expect(window.locator("[data-trace-panel]")).toHaveCount(0);
  }
}

export async function openWorkbench(window: Page): Promise<void> {
  await window.locator('[data-nav="工作台"]').click();
  await expect(window.locator("[data-workbench]")).toBeVisible();
  await closeTracePanel(window);
}

export async function createSession(
  window: Page,
  title: string,
): Promise<string> {
  await openWorkbench(window);
  await window.locator("[data-session-create]").click();
  await window.locator("[data-session-title-input]").fill(title);
  await window.getByRole("button", { name: "创建" }).click();
  const created = window.locator("[data-session-item]").filter({ hasText: title });
  await expect(created).toBeVisible();
  const sessionId = await created.getAttribute("data-session-id");
  expect(sessionId).toBeTruthy();
  await expect(window.locator("[data-chat-pane]")).toContainText(sessionId!);
  return sessionId!;
}

export async function reselectSession(
  window: Page,
  sessionId: string,
): Promise<void> {
  await openWorkbench(window);
  await window.locator(`[data-session-item][data-session-id="${sessionId}"]`).click();
  await expect(window.locator("[data-chat-pane]")).toContainText(sessionId);
}

export function appendThinkingHistory(
  sessionId: string,
  thinking: string,
  text: string,
): void {
  const path = join(homedir(), ".agent2026", "pi-sessions", `${sessionId}.jsonl`);
  const lines = readFileSync(path, "utf8").trimEnd().split(/\r?\n/);
  const now = new Date().toISOString();
  lines.push(
    JSON.stringify({
      type: "message",
      id: `e2e-thinking-${Date.now()}`,
      createdAt: now,
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking },
          { type: "text", text },
        ],
        api: "e2e",
        provider: "e2e",
        model: "e2e",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: Date.now(),
      },
    }),
  );
  writeFileSync(path, `${lines.join("\n")}\n`);
}

export function appendTurnHistory(sessionId: string, turns: number): void {
  const path = join(homedir(), ".agent2026", "pi-sessions", `${sessionId}.jsonl`);
  const lines = readFileSync(path, "utf8").trimEnd().split(/\r?\n/);
  const now = new Date().toISOString();
  for (let i = 1; i <= turns; i += 1) {
    lines.push(
      JSON.stringify({
        type: "message",
        id: `e2e-turn-user-${i}-${Date.now()}`,
        createdAt: now,
        message: {
          role: "user",
          content: `E2E_TURN_USER_${i}`,
          timestamp: Date.now(),
        },
      }),
    );
    lines.push(
      JSON.stringify({
        type: "message",
        id: `e2e-turn-assistant-${i}-${Date.now()}`,
        createdAt: now,
        message: {
          role: "assistant",
          content: [{ type: "text", text: `E2E_TURN_ASSISTANT_${i}` }],
          api: "e2e",
          provider: "e2e",
          model: "e2e",
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: "stop",
          timestamp: Date.now(),
        },
      }),
    );
  }
  writeFileSync(path, `${lines.join("\n")}\n`);
}

export function appendUsageHistory(
  sessionId: string,
  text: string,
  usage: {
    input: number;
    output: number;
    totalTokens: number;
    costTotal?: number;
  },
): void {
  const path = join(homedir(), ".agent2026", "pi-sessions", `${sessionId}.jsonl`);
  const lines = readFileSync(path, "utf8").trimEnd().split(/\r?\n/);
  const now = new Date().toISOString();
  lines.push(
    JSON.stringify({
      type: "message",
      id: `e2e-usage-${Date.now()}`,
      createdAt: now,
      message: {
        role: "assistant",
        content: [{ type: "text", text }],
        api: "e2e",
        provider: "e2e",
        model: "e2e",
        usage: {
          input: usage.input,
          output: usage.output,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: usage.totalTokens,
          cost: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            total: usage.costTotal ?? 0,
          },
        },
        stopReason: "stop",
        timestamp: Date.now(),
      },
    }),
  );
  writeFileSync(path, `${lines.join("\n")}\n`);
}

export async function sendMessage(window: Page, content: string): Promise<void> {
  await closeTracePanel(window);
  await window.locator("[data-composer-input]").fill(content);
  await window.locator("[data-composer-send]").click();
}

export async function waitForRunStatus(
  window: Page,
  status: string,
  timeout = 90_000,
): Promise<void> {
  await expect(
    window.locator("[data-chat-pane] .session-header span.font-mono"),
  ).toContainText(`· ${status}`, { timeout });
}

export async function chooseGlassOption(
  window: Page,
  trigger: string,
  value: string,
): Promise<void> {
  await window.locator(trigger).click();
  const option = window.locator(`[role="option"][data-value="${value}"]`);
  await expect(option).toBeVisible();
  await option.click();
}

export async function setPermissionMode(
  window: Page,
  mode: "default" | "ask_all" | "allowlist",
): Promise<void> {
  await window.locator('[data-nav="设置"]').click();
  await expect(window.locator("[data-settings-page]")).toBeVisible();
  await window.locator('[data-settings-nav="section-permissions"]').click();
  await chooseGlassOption(window, "#perm-mode", mode);
  await window.locator("[data-settings-save-permissions]").click();
  await expect(window.locator("[data-settings-hint]")).toContainText("已保存");
}

export async function expandToolCard(card: Locator): Promise<void> {
  await expect(card).toBeVisible();
  const toggle = card.getByRole("button").first();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

export async function waitForToolCard(
  window: Page,
  name: string | RegExp,
  timeout = 90_000,
): Promise<Locator> {
  const card =
    typeof name === "string"
      ? window.locator(`[data-tool-card][data-tool-name="${name}"]`)
      : window.locator("[data-tool-card]").filter({ hasText: name });
  await expect(card.first()).toBeVisible({ timeout });
  return card.first();
}
