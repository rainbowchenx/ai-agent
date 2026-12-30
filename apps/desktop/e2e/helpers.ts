import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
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

export async function launchWorkbench(isolated?: { home: string; workspace: string }): Promise<LaunchedApp> {
  const userDataDir = mkdtempSync(join(tmpdir(), "agent2026-e2e-"));
  const app = await electron.launch({
    executablePath: electronPath,
    args: [desktopRoot, `--user-data-dir=${userDataDir}`],
    cwd: desktopRoot,
    timeout: 90_000,
    env: {
      ...process.env,
      ...(isolated ? { HOME: isolated.home, USERPROFILE: isolated.home } : {}),
      ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
    },
  });
  try {
    const window = await app.firstWindow();
    await window.waitForLoadState("domcontentloaded");
    await expect(window.locator("[data-workbench]")).toBeVisible();
    await expect(window.locator("[data-app-error]")).toHaveCount(0);
    if (isolated) {
      expect(existsSync(join(isolated.home, ".agent2026", "config.yaml"))).toBe(true);
      const { baseUrl, token } = await getServerAuth(window);
      const response = await fetch(baseUrl + "/workspace/trust", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ path: isolated.workspace }),
      });
      expect(response.ok).toBeTruthy();
      await window.reload();
      await expect(window.locator("[data-workbench]")).toBeVisible();
    } else {
      await ensureTrustedWorkspace(window);
    }
    return { app, window };
  } catch (error) {
    await app.close();
    throw error;
  }
}

export async function getServerBaseUrl(page: Page): Promise<string> {
  return page.evaluate(() => window.agentDesktop.getServerBaseUrl());
}

export async function getServerAuth(page: Page): Promise<{
  baseUrl: string;
  token: string;
}> {
  return page.evaluate(() => window.agentDesktop.getServerAuth());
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

export function hashContent(text: string): string {
  return `sha256:${createHash("sha256").update(text).digest("hex")}`;
}

export function evidenceSourceId(input: {
  path: string;
  version: string;
  startLine: number;
  endLine: number;
}): string {
  return `src_${createHash("sha256")
    .update(
      `${input.path}\n${input.version}\n${input.startLine}\n${input.endLine}`,
    )
    .digest("hex")
    .slice(0, 12)}`;
}

export function sessionJsonlPath(sessionId: string): string {
  return join(homedir(), ".agent2026", "pi-sessions", `${sessionId}.jsonl`);
}

export async function getServerConfig(window: Page): Promise<Record<string, unknown>> {
  const auth = await getServerAuth(window);
  const response = await fetch(`${auth.baseUrl}/config`, {
    headers: { Authorization: `Bearer ${auth.token}` },
  });
  if (!response.ok) {
    throw new Error(`get config ${response.status}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

export async function ensureBuiltinTools(
  window: Page,
  names: string[],
): Promise<Record<string, unknown>> {
  const original = await getServerConfig(window);
  const agents = original.agents as {
    default: { tools: { builtin: string[] } };
  };
  const builtin = [...agents.default.tools.builtin];
  for (const name of names) {
    if (!builtin.includes(name)) {
      builtin.push(name);
    }
  }
  await putServerConfig(window, {
    ...original,
    agents: {
      ...agents,
      default: {
        ...agents.default,
        tools: {
          ...agents.default.tools,
          builtin,
        },
      },
    },
  });
  return original;
}

export async function putServerConfig(
  window: Page,
  config: Record<string, unknown>,
): Promise<void> {
  const auth = await getServerAuth(window);
  const response = await fetch(`${auth.baseUrl}/config`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${auth.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(config),
  });
  if (!response.ok) {
    throw new Error(`put config ${response.status}`);
  }
}

export async function getWorkspaceDefaultPath(window: Page): Promise<string> {
  const auth = await getServerAuth(window);
  const response = await fetch(`${auth.baseUrl}/workspace`, {
    headers: { Authorization: `Bearer ${auth.token}` },
  });
  if (!response.ok) {
    throw new Error(`get workspace ${response.status}`);
  }
  const view = (await response.json()) as { defaultPath?: string };
  if (!view.defaultPath) {
    throw new Error("workspace defaultPath missing");
  }
  return view.defaultPath;
}

export function writeCompareFixtures(workspaceRoot: string): {
  oldPath: string;
  newPath: string;
  oldAbs: string;
  newAbs: string;
  oldText: string;
  newText: string;
} {
  const oldPath = "e2e-compare-old.md";
  const newPath = "e2e-compare-new.md";
  const oldText = "旧权限：默认放行\n";
  const newText = "新权限：逐次确认\n";
  const oldAbs = join(workspaceRoot, oldPath);
  const newAbs = join(workspaceRoot, newPath);
  writeFileSync(oldAbs, oldText, "utf8");
  writeFileSync(newAbs, newText, "utf8");
  return { oldPath, newPath, oldAbs, newAbs, oldText, newText };
}

export function removeCompareFixtures(workspaceRoot: string): void {
  for (const name of ["e2e-compare-old.md", "e2e-compare-new.md"]) {
    const path = join(workspaceRoot, name);
    if (existsSync(path)) {
      unlinkSync(path);
    }
  }
}

export function appendReportHistory(
  sessionId: string,
  input: {
    oldPath: string;
    newPath: string;
    oldText: string;
    newText: string;
    stale?: boolean;
  },
  home = homedir(),
): { oldSourceId: string; newSourceId: string } {
  const oldVersion = input.stale ? "sha256:stale" : hashContent(input.oldText);
  const newVersion = hashContent(input.newText);
  const oldSourceId = evidenceSourceId({
    path: input.oldPath,
    version: oldVersion,
    startLine: 1,
    endLine: 1,
  });
  const newSourceId = evidenceSourceId({
    path: input.newPath,
    version: newVersion,
    startLine: 1,
    endLine: 1,
  });
  const path = join(home, ".agent2026", "pi-sessions", `${sessionId}.jsonl`);
  const lines = readFileSync(path, "utf8").trimEnd().split(/\r?\n/);
  const now = new Date().toISOString();
  const stamp = Date.now();
  const evidenceLine = (payload: Record<string, unknown>) =>
    `EVIDENCE ${JSON.stringify(payload)}`;
  lines.push(
    JSON.stringify({
      type: "message",
      id: `e2e-report-user-${stamp}`,
      createdAt: now,
      message: {
        role: "user",
        content: `比较 ${input.oldPath} 和 ${input.newPath} 的差异`,
        timestamp: stamp,
      },
    }),
    JSON.stringify({
      type: "message",
      id: `e2e-report-tool-old-${stamp}`,
      createdAt: now,
      message: {
        role: "toolResult",
        toolCallId: "e2e-read-old",
        toolName: "read_file",
        content: [
          {
            type: "text",
            text: `${evidenceLine({
              sourceId: oldSourceId,
              path: input.oldPath,
              version: oldVersion,
              startLine: 1,
              endLine: 1,
              complete: true,
              excerpt: input.oldText.trim(),
            })}\n${input.oldText.trim()}`,
          },
        ],
        isError: false,
        timestamp: stamp,
      },
    }),
    JSON.stringify({
      type: "message",
      id: `e2e-report-tool-new-${stamp}`,
      createdAt: now,
      message: {
        role: "toolResult",
        toolCallId: "e2e-read-new",
        toolName: "read_file",
        content: [
          {
            type: "text",
            text: `${evidenceLine({
              sourceId: newSourceId,
              path: input.newPath,
              version: newVersion,
              startLine: 1,
              endLine: 1,
              complete: true,
              excerpt: input.newText.trim(),
            })}\n${input.newText.trim()}`,
          },
        ],
        isError: false,
        timestamp: stamp,
      },
    }),
    JSON.stringify({
      type: "message",
      id: `e2e-report-assistant-${stamp}`,
      createdAt: now,
      message: {
        role: "assistant",
        content: [
          {
            type: "text",
            text: [
              "对比完成",
              "```diff-report",
              JSON.stringify({
                goal: "找出权限变化",
                coverage: [
                  { path: input.oldPath, complete: true, sourceId: oldSourceId },
                  { path: input.newPath, complete: true, sourceId: newSourceId },
                ],
                diffs: [
                  {
                    id: "d1",
                    summary: "权限策略变化",
                    old: { sourceId: oldSourceId },
                    new: { sourceId: newSourceId },
                  },
                ],
                pending: ["核对默认模式"],
                next: ["导出报告"],
              }),
              "```",
            ].join("\n"),
          },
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
        timestamp: stamp,
      },
    }),
  );
  writeFileSync(path, `${lines.join("\n")}\n`);
  return { oldSourceId, newSourceId };
}

export async function stubSaveDialog(
  app: ElectronApplication,
  filePath: string,
  overwrite: "allow" | "deny" = "allow",
): Promise<void> {
  await app.evaluate(
    ({ dialog }, payload) => {
      dialog.showSaveDialog = (async () => ({
        canceled: false,
        filePath: payload.filePath,
      })) as typeof dialog.showSaveDialog;
      dialog.showMessageBox = (async () => ({
        response: payload.overwrite === "allow" ? 1 : 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    },
    { filePath, overwrite },
  );
}

export async function stubOpenFiles(
  app: ElectronApplication,
  filePaths: string[],
): Promise<void> {
  await app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: paths,
    })) as typeof dialog.showOpenDialog;
  }, filePaths);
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
  await expect(window.locator("[data-chat-pane]")).toHaveAttribute(
    "data-active-session",
    sessionId!,
  );
  return sessionId!;
}

export async function reselectSession(
  window: Page,
  sessionId: string,
): Promise<void> {
  await openWorkbench(window);
  await window.locator(`[data-session-item][data-session-id="${sessionId}"]`).click();
  await expect(window.locator("[data-chat-pane]")).toHaveAttribute("data-active-session", sessionId);
}

export function appendThinkingHistory(
  sessionId: string,
  thinking: string,
  text: string,
  home = homedir(),
): void {
  const path = join(home, ".agent2026", "pi-sessions", `${sessionId}.jsonl`);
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
    window.locator("[data-chat-pane] .session-header span.font-mono").first(),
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
