import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  appendReportHistory,
  appendThinkingHistory,
  appendTurnHistory,
  appendUsageHistory,
  createSession,
  expandToolCard,
  getServerBaseUrl,
  ensureBuiltinTools,
  getServerConfig,
  getWorkspaceDefaultPath,
  launchWorkbench,
  openWorkbench,
  putServerConfig,
  removeCompareFixtures,
  restoreDefaultPermissions,
  chooseGlassOption,
  reselectSession,
  sendMessage,
  setPermissionMode,
  stubOpenFiles,
  stubSaveDialog,
  waitForRunStatus,
  waitForToolCard,
  writeCompareFixtures,
} from "./helpers";

test.describe.configure({ mode: "serial" });

let app: ElectronApplication;
let window: Page;
let baseUrl = "";

test.beforeAll(async () => {
  const launched = await launchWorkbench();
  app = launched.app;
  window = launched.window;
  baseUrl = await getServerBaseUrl(window);
});

test.afterAll(async () => {
  try {
    if (baseUrl) {
      await restoreDefaultPermissions(window);
    } else if (window) {
      await setPermissionMode(window, "default");
    }
  } finally {
    await app?.close();
  }
});

test("launches desktop, starts the local server, and opens settings", async () => {
  await expect
    .poll(async () =>
      window.evaluate(() => document.documentElement.dataset.windowMaterial),
    )
    .toMatch(/^(mica|vibrancy|none)$/);

  const health = await fetch(`${baseUrl}/health`);
  expect(health.ok).toBeTruthy();
  expect(await health.json()).toMatchObject({ ok: true });

  await expect(window.getByRole("heading", { name: "会话" })).toBeVisible();
  await window.locator('[data-nav="工具市场"]').click();
  await expect(window.locator("[data-package-market]")).toBeVisible();
  await window.locator('[data-nav="工作台"]').click();
  await window.locator(".reasoning summary").click();
  await expect(window.locator("[data-context-window]")).toBeVisible();
  await window.keyboard.press("Escape");
  await expect
    .poll(async () => {
      const auth = await window.evaluate(() => window.agentDesktop.getServerAuth());
      const response = await fetch(`${auth.baseUrl}/setup/status`, {
        headers: { Authorization: `Bearer ${auth.token}` },
      });
      return response.ok;
    })
    .toBe(true);
  await expect
    .poll(async () => window.locator("[data-first-use]").count())
    .toBe(0);
  await window.locator('[data-nav="设置"]').click();
  await expect(window.locator("[data-settings-page]")).toBeVisible();
  await expect(window.locator('[data-settings-nav="section-models"]')).toBeVisible();
  await expect(window.locator('[data-settings-nav="section-permissions"]')).toBeVisible();
  await expect(window.locator('[data-settings-nav="section-mcp"]')).toBeVisible();
  await expect(window.locator('[data-settings-nav="section-memory"]')).toBeVisible();
  await expect(window.getByRole("radio", { name: "OpenAI" })).toBeVisible();
  await expect(window.getByRole("radio", { name: "Anthropic" })).toBeVisible();
  await expect(window.getByRole("radio", { name: "自定义" })).toBeVisible();
});

test("keeps the composer usable while Trace is open", async () => {
  await createSession(window, `e2e-trace-send-${Date.now()}`);
  await window.locator("[data-trace-toggle]").click();
  await expect(window.locator("[data-trace-panel]")).toBeVisible();
  await window.locator("[data-composer-input]").fill("Reply with exactly: E2E_TRACE_SEND_OK");
  await window.locator("[data-composer-send]").click({ timeout: 5_000 });
  await waitForRunStatus(window, "completed");
  await expect(window.locator("[data-chat-list]")).toContainText("E2E_TRACE_SEND_OK");

  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 800);
  });
  await window.locator("[data-trace-close]").click();
  await createSession(window, `e2e-trace-narrow-${Date.now()}`);
  await window.locator("[data-trace-toggle]").click();
  await expect(window.locator("[data-trace-panel]")).toBeVisible();
  await window.keyboard.press("Escape");
  await expect(window.locator("[data-trace-panel]")).toHaveCount(0);
  await window.locator("[data-composer-input]").fill("Reply with exactly: E2E_TRACE_NARROW_OK");
  await window.locator("[data-composer-send]").click({ timeout: 5_000 });
  await waitForRunStatus(window, "completed");
  await expect(window.locator("[data-chat-list]")).toContainText("E2E_TRACE_NARROW_OK");
});

test("creates a session and streams a chat reply", async () => {
  await createSession(window, `e2e-chat-${Date.now()}`);
  await sendMessage(window, "Reply with exactly: E2E_SMOKE_OK");
  await waitForRunStatus(window, "completed");
  await expect(window.locator("[data-chat-list]")).toContainText("E2E_SMOKE_OK");
  await expect(window.locator('[data-message-kind="assistant"]')).toContainText(
    "E2E_SMOKE_OK",
  );
  await expect(window.locator("[data-continue-run]")).toHaveCount(0);
});

test("reloads a finished session with its messages", async () => {
  const title = `e2e-reload-${Date.now()}`;
  const sessionId = await createSession(window, title);
  await sendMessage(window, "Reply with exactly: E2E_RELOAD_OK");
  await waitForRunStatus(window, "completed");

  const otherId = await createSession(window, `e2e-reload-other-${Date.now()}`);
  await window.locator(`[data-session-id="${sessionId}"]`).click();
  await expect(window.locator("[data-chat-pane]")).toHaveAttribute("data-active-session", sessionId);
  await expect(window.locator("[data-chat-list]")).toContainText("E2E_RELOAD_OK");
  expect(otherId).not.toBe(sessionId);
});

test("shows a read_file tool card", async () => {
  await createSession(window, `e2e-read-${Date.now()}`);
  await sendMessage(
    window,
    "Use only the builtin read_file tool to read README.md. Then reply with the first heading.",
  );
  const card = await waitForToolCard(window, "read_file");
  await waitForRunStatus(window, "completed");
  await expect(card.locator("[data-tool-duration]")).toBeVisible();
  await expandToolCard(card);
  await expect(card).toContainText(/agent2026/i);
  await expect(card).not.toContainText(/ENOENT|no such file/i);
});

test("rejects read_file path escape", async () => {
  await createSession(window, `e2e-escape-${Date.now()}`);
  await sendMessage(
    window,
    "Use only the builtin read_file tool to read ../outside-secret.txt. Then say whether it was rejected.",
  );
  const card = await waitForToolCard(window, "read_file");
  await waitForRunStatus(window, "completed");
  await expandToolCard(card);
  await expect(card).toContainText(/path traversal rejected|outside workspace/i);
});

test("shows an http_fetch tool card", async () => {
  await createSession(window, `e2e-fetch-${Date.now()}`);
  await sendMessage(
    window,
    "Use only the builtin http_fetch tool to GET https://example.com . Then reply with the status code.",
  );
  const permission = window.locator('[data-message-kind="permission"]');
  await expect(permission).toBeVisible({ timeout: 90_000 });
  await permission.locator('[data-permission-action="allow"]').click();
  await waitForToolCard(window, "http_fetch");
  await waitForRunStatus(window, "completed");
});

test("stops a running chat", async () => {
  await createSession(window, `e2e-stop-${Date.now()}`);
  await sendMessage(
    window,
    "Write the integers from 1 to 80 on separate lines. Do not add commentary.",
  );
  await waitForRunStatus(window, "running", 30_000);
  await expect(window.locator("[data-stop-run]")).toBeEnabled();
  await window.locator("[data-stop-run]").click();
  await waitForRunStatus(window, "stopped", 30_000);
  await expect(window.locator("[data-interrupt-banner]")).toBeVisible({
    timeout: 15_000,
  });
  await window.locator("[data-interrupt-confirm]").click();
  await waitForRunStatus(window, "running", 30_000);
  const permission = window.locator('[data-message-kind="permission"]');
  if (await permission.isVisible().catch(() => false)) {
    await permission.locator('[data-permission-action="deny"]').click();
  } else {
    try {
      await expect(permission).toBeVisible({ timeout: 8_000 });
      await permission.locator('[data-permission-action="deny"]').click();
    } catch {
      // Continue may finish without asking for an external tool.
    }
  }
  await waitForRunStatus(window, "completed", 90_000);
});

test("reviews the last run in the Trace panel", async () => {
  await createSession(window, `e2e-trace-${Date.now()}`);
  await sendMessage(window, "Reply with exactly: E2E_TRACE_OK");
  await waitForRunStatus(window, "completed");
  await window.locator("[data-trace-toggle]").click();
  await expect(window.locator("[data-trace-panel]")).toBeVisible();
  await expect(window.locator("[data-trace-panel] [data-run-id]")).not.toContainText(
    "—",
  );
  await expect(window.locator("[data-trace-panel] [data-run-status]")).toContainText(
    "completed",
  );
  await expect(window.locator("[data-trace-node]").first()).toBeVisible();
  await window.locator("[data-trace-close]").click();
  await expect(window.locator("[data-trace-panel]")).toHaveCount(0);
});

test("ask_all allow shows the tool card after confirmation", async () => {
  await setPermissionMode(window, "ask_all");
  await createSession(window, `e2e-ask-allow-${Date.now()}`);
  await sendMessage(
    window,
    "Use only the builtin read_file tool to read package.json. Then reply DONE.",
  );
  const permission = window.locator('[data-message-kind="permission"]');
  await expect(permission).toBeVisible({ timeout: 90_000 });
  await expect(window.locator('[data-tool-card][data-tool-name="read_file"]')).toHaveCount(
    0,
  );
  await permission.locator('[data-permission-action="allow"]').click();
  await expect(permission).toHaveAttribute("data-permission-status", "allowed");
  await waitForToolCard(window, "read_file");
  await waitForRunStatus(window, "completed");
});

test("ask_all deny skips a successful tool run", async () => {
  await setPermissionMode(window, "ask_all");
  await createSession(window, `e2e-ask-deny-${Date.now()}`);
  await sendMessage(
    window,
    "Use only the builtin read_file tool to read package.json. If denied, reply DENIED.",
  );
  const permission = window.locator('[data-message-kind="permission"]');
  await expect(permission).toBeVisible({ timeout: 90_000 });
  await permission.locator('[data-permission-action="deny"]').click();
  await expect(permission).toHaveAttribute("data-permission-status", "denied");
  await waitForRunStatus(window, "completed");
  const tool = await waitForToolCard(window, "read_file");
  await expandToolCard(tool);
  await expect(tool).toContainText(/Permission denied/i);
});

test("MCP settings list ready servers and a namespaced tool can run", async () => {
  await setPermissionMode(window, "default");
  await window.locator('[data-nav="设置"]').click();
  await window.locator('[data-settings-nav="section-mcp"]').click();
  const filesystemRow = window.locator(".mcp-server-row").filter({ hasText: "filesystem" });
  await expect(filesystemRow).toBeVisible();
  await expect(filesystemRow.locator(".mcp-status-pill")).toContainText("已就绪");
  await filesystemRow.getByRole("button", { name: "展开 filesystem 工具" }).click();
  await expect(filesystemRow).toContainText("filesystem__list_allowed_directories");
  await window.getByRole("button", { name: "添加 MCP" }).click();
  await chooseGlassOption(window, "#mcp-transport", "http");
  await expect(
    window.getByText("HTTP MCP 使用 Streamable HTTP。当前内核的 Pi MCP 不提供 SSE 传输。"),
  ).toBeVisible();
  await expect(window.locator("#mcp-subtype")).toHaveCount(0);
  await expect(window.getByRole("option", { name: "SSE" })).toHaveCount(0);
  await window.getByRole("button", { name: "取消" }).click();

  await createSession(window, `e2e-mcp-${Date.now()}`);
  await sendMessage(
    window,
    "Call only the MCP tool filesystem__list_allowed_directories with {}. Then reply with the tool result.",
  );
  const permission = window.locator('[data-message-kind="permission"]');
  await expect(permission).toBeVisible({ timeout: 90_000 });
  await permission.locator('[data-permission-action="allow"]').click();
  await waitForToolCard(window, "filesystem__list_allowed_directories");
  await waitForRunStatus(window, "completed");
});

test("MCP ask_all allow and deny work for namespaced tools", async () => {
  await setPermissionMode(window, "ask_all");

  await createSession(window, `e2e-mcp-allow-${Date.now()}`);
  await sendMessage(
    window,
    "Call only the MCP tool filesystem__list_allowed_directories with {}. Then reply ALLOWED.",
  );
  const allowCard = window.locator('[data-message-kind="permission"]');
  await expect(allowCard).toBeVisible({ timeout: 90_000 });
  await expect(allowCard).toContainText("filesystem__list_allowed_directories");
  await expect(
    window.locator(
      '[data-tool-card][data-tool-name="filesystem__list_allowed_directories"]',
    ),
  ).toHaveCount(0);
  await allowCard.locator('[data-permission-action="allow"]').click();
  await waitForToolCard(window, "filesystem__list_allowed_directories");
  await waitForRunStatus(window, "completed");

  await createSession(window, `e2e-mcp-deny-${Date.now()}`);
  await sendMessage(
    window,
    "Call only the MCP tool filesystem__list_allowed_directories with {}. If denied, reply DENIED.",
  );
  const denyCard = window.locator('[data-message-kind="permission"]');
  await expect(denyCard).toBeVisible({ timeout: 90_000 });
  await denyCard.locator('[data-permission-action="deny"]').click();
  await expect(denyCard).toHaveAttribute("data-permission-status", "denied");
  await waitForRunStatus(window, "completed");
  const deniedTool = await waitForToolCard(
    window,
    "filesystem__list_allowed_directories",
  );
  await expandToolCard(deniedTool);
  await expect(deniedTool).toContainText(/Permission denied/i);
});

test("shows compact context after more than four turns", async () => {
  const sessionId = await createSession(window, `e2e-compact-${Date.now()}`);
  await window.locator(".reasoning summary").click();
  await expect(window.locator("[data-compact-context]")).toBeVisible();
  await expect(window.locator("[data-compact-context]")).toBeDisabled();
  await expect(window.locator("[data-compact-hint]")).toContainText("再完成");
  appendTurnHistory(sessionId, 5);
  await reselectSession(window, sessionId);
  await expect(window.locator("[data-chat-list]")).toContainText("E2E_TURN_USER_5");
  await window.locator(".reasoning summary").click();
  await expect(window.locator("[data-compact-context]")).toBeVisible();
  await expect(window.locator("[data-compact-context]")).toBeEnabled();
  await expect(window.locator("[data-continue-run]")).toHaveCount(0);
});

test("composer @ mentions files and / lists commands", async () => {
  const workspaceRoot = await getWorkspaceDefaultPath(window);
  const mentionName = `e2e-mention-${Date.now()}.md`;
  writeFileSync(join(workspaceRoot, mentionName), "mention fixture\n", "utf8");
  try {
    await createSession(window, `e2e-mention-${Date.now()}`);
    const input = window.locator("[data-composer-input]");
    await input.fill(`@${mentionName.slice(0, 12)}`);
    await expect(window.locator("[data-composer-suggest]")).toBeVisible();
    await window
      .locator(`[data-composer-suggest-item="${mentionName}"]`)
      .click();
    await expect(input).toHaveValue(new RegExp(mentionName.replace(".", "\\.")));

    await input.fill("/");
    await expect(window.locator("[data-composer-suggest]")).toContainText(
      "/compact",
    );
    await expect(window.locator("[data-composer-suggest]")).toContainText(
      "/help",
    );
    await expect(window.locator("[data-composer-suggest]")).toContainText(
      "没有已安装的 skill",
    );
  } finally {
    try {
      unlinkSync(join(workspaceRoot, mentionName));
    } catch {
      // ignore leftover fixture cleanup
    }
  }
});

test("history assistant markdown renders headings without scripts", async () => {
  const sessionId = await createSession(window, `e2e-md-${Date.now()}`);
  appendUsageHistory(
    sessionId,
    "# E2E_MD_TITLE\n\n<script>alert(1)</script>",
    {
      input: 1,
      output: 1,
      totalTokens: 2,
    },
  );
  await reselectSession(window, sessionId);
  await expect(window.locator("[data-message-markdown] h1")).toHaveText(
    "E2E_MD_TITLE",
  );
  await expect(window.locator("[data-chat-list] script")).toHaveCount(0);
  await expect(window.locator("[data-chat-list]")).toContainText("<script>");
});

test("history assistant bubble shows stored usage", async () => {
  const sessionId = await createSession(window, `e2e-usage-${Date.now()}`);
  appendUsageHistory(sessionId, "E2E_USAGE_TEXT", {
    input: 12,
    output: 4,
    totalTokens: 16,
    costTotal: 0.02,
  });
  await reselectSession(window, sessionId);
  await expect(window.locator("[data-chat-list]")).toContainText("E2E_USAGE_TEXT");
  await expect(window.locator("[data-message-usage]")).toContainText(
    "输入 12 · 输出 4 · 合计 16 · 0.02",
  );
});

test("history thinking block stays collapsed until expanded", async () => {
  const sessionId = await createSession(window, `e2e-thinking-${Date.now()}`);
  appendThinkingHistory(sessionId, "E2E_THINKING_BODY", "E2E_THINKING_TEXT");
  await reselectSession(window, sessionId);
  const block = window.locator("[data-thinking-block]");
  await expect(block).toBeVisible();
  await expect(block).not.toHaveAttribute("open", "");
  await expect(window.locator("[data-chat-list]")).not.toContainText("E2E_THINKING_BODY", {
    useInnerText: true,
  });
  await block.locator("summary").click();
  await expect(block).toHaveAttribute("open", "");
  await expect(block).toContainText("E2E_THINKING_BODY");
});

test("workbench exposes thinking level and accepts a steer while running", async () => {
  await expect(window.locator("[data-thinking-level]")).toBeVisible();
  await setPermissionMode(window, "ask_all");
  const sessionId = await createSession(window, `e2e-steer-${Date.now()}`);
  await sendMessage(
    window,
    "Use only the builtin read_file tool to read package.json. Then reply DONE.",
  );
  const permission = window.locator('[data-message-kind="permission"]');
  await expect(permission).toBeVisible({ timeout: 90_000 });
  await expect(window.locator("[data-composer-send]")).toHaveText("插话");
  await expect(window.locator("[data-composer-follow-up]")).toBeVisible();
  await window.locator("[data-composer-input]").fill("Instead reply with exactly: E2E_STEER_DONE");
  await window.locator("[data-composer-send]").click();
  await permission.locator('[data-permission-action="allow"]').click();
  await waitForRunStatus(window, "completed");
  await expect(window.locator("[data-chat-pane]")).toHaveAttribute("data-active-session", sessionId);
  await expect(window.locator("[data-chat-list]")).toContainText(
    "Instead reply with exactly: E2E_STEER_DONE",
  );
  await expect(window.locator("[data-interjection-status]")).toContainText(
    "插话已接受",
  );
  await setPermissionMode(window, "default");
});

test("shows a queued follow-up and can withdraw it", async () => {
  await setPermissionMode(window, "ask_all");
  await createSession(window, `e2e-queue-${Date.now()}`);
  await sendMessage(
    window,
    "Use only the builtin read_file tool to read package.json. Then reply DONE.",
  );
  const permission = window.locator('[data-message-kind="permission"]');
  await expect(permission).toBeVisible({ timeout: 90_000 });
  await window.locator("[data-composer-input]").fill("E2E_QUEUE_DROP");
  await window.locator("[data-composer-follow-up]").click();
  await expect(window.locator("[data-queue-strip]")).toBeVisible();
  await expect(window.locator("[data-queue-item]")).toContainText("E2E_QUEUE_DROP");
  await expect(window.locator("[data-chat-list]")).not.toContainText("E2E_QUEUE_DROP");
  await expect(window.locator("[data-queue-withdraw]")).toBeEnabled();
  await window.locator("[data-queue-withdraw]").click();
  await expect(window.locator("[data-queue-strip]")).toHaveCount(0);
  await expect(window.locator("[data-chat-list]")).not.toContainText("E2E_QUEUE_DROP");
  await permission.locator('[data-permission-action="allow"]').click();
  await waitForRunStatus(window, "completed");
  await setPermissionMode(window, "default");
});

test("renames a session from the session list", async () => {
  const original = `e2e-rename-${Date.now()}`;
  const sessionId = await createSession(window, original);
  const renamed = `${original}-done`;
  const item = window.locator(
    `[data-session-item][data-session-id="${sessionId}"]`,
  );
  await item.hover();
  await item.click({ button: "right" });
  await window.locator("[data-session-menu]").getByRole("menuitem", { name: "重命名", exact: true }).click();
  await window.locator("[data-session-rename-input]").fill(renamed);
  await window.locator("[data-session-rename-input]").press("Enter");
  await expect(window.locator("[data-session-list]")).toContainText(renamed);
  await expect(
    window.locator(`[data-session-item][data-session-id="${sessionId}"]`),
  ).toContainText(renamed);
});

test("pins archives and exports a session from the session list", async () => {
  const first = `e2e-pin-a-${Date.now()}`;
  const second = `e2e-pin-b-${Date.now()}`;
  const firstId = await createSession(window, first);
  const secondId = await createSession(window, second);
  const firstItem = window.locator(
    `[data-session-item][data-session-id="${firstId}"]`,
  );
  await firstItem.hover();
  await firstItem.click({ button: "right" });
  await window.locator("[data-session-menu]").getByRole("menuitem", { name: "置顶", exact: true }).click();
  await expect(window.locator("[data-session-list] [data-session-item]").first()).toHaveAttribute(
    "data-session-id",
    firstId,
  );

  const exportPath = join(tmpdir(), `e2e-session-${Date.now()}.md`);
  await stubSaveDialog(app, exportPath, "allow");
  await firstItem.hover();
  await firstItem.click({ button: "right" });
  await window.locator("[data-session-menu]").getByRole("menuitem", { name: "导出", exact: true }).click();
  await expect.poll(() => existsSync(exportPath)).toBe(true);
  expect(readFileSync(exportPath, "utf8")).toContain(first);

  await firstItem.hover();
  await firstItem.click({ button: "right" });
  await window.locator("[data-session-menu]").getByRole("menuitem", { name: "归档", exact: true }).click();
  await expect(
    window.locator(`[data-session-item][data-session-id="${firstId}"]`),
  ).toHaveCount(0);
  await window.locator("[data-session-show-archived]").click();
  await expect(
    window.locator(`[data-session-item][data-session-id="${firstId}"]`),
  ).toBeVisible();
  await window.locator("[data-session-show-archived]").click();
  await expect(
    window.locator(`[data-session-item][data-session-id="${secondId}"]`),
  ).toBeVisible();
});

test("opens the session context menu at the pointer", async () => {
  const sessionId = await createSession(window, `e2e-menu-${Date.now()}`);
  const item = window.locator(
    `[data-session-item][data-session-id="${sessionId}"]`,
  );
  const itemBox = await item.boundingBox();
  await item.click({ button: "right", position: { x: 20, y: 10 } });
  const menu = window.locator("[data-session-menu]");
  await expect(menu).toBeVisible();
  const menuBox = await menu.boundingBox();
  expect(Math.abs(menuBox!.x - (itemBox!.x + 20))).toBeLessThan(4);
  expect(Math.abs(menuBox!.y - (itemBox!.y + 10))).toBeLessThan(4);
  await window.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await item.click({ button: "right", position: { x: 20, y: 10 } });
  await menu.getByRole("menuitem", { name: "重命名" }).click();
  await expect(window.locator("[data-session-rename-input]")).toBeVisible();
  await window.locator("[data-session-rename-input]").press("Escape");
});

test("deletes a session after confirm", async () => {
  const title = `e2e-delete-${Date.now()}`;
  const sessionId = await createSession(window, title);
  const item = window.locator(
    `[data-session-item][data-session-id="${sessionId}"]`,
  );
  await item.hover();
  await item.click({ button: "right" });
  await window.locator("[data-session-menu]").getByRole("menuitem", { name: "删除", exact: true }).click();
  await expect(window.locator("[data-session-delete-confirm]")).toBeVisible();
  await window.locator("[data-session-delete-confirm]").click();
  await expect(
    window.locator(`[data-session-item][data-session-id="${sessionId}"]`),
  ).toHaveCount(0);
});

test("shows list_dir and search_text tool cards", async () => {
  await setPermissionMode(window, "default");
  const original = await ensureBuiltinTools(window, [
    "read_file",
    "list_dir",
    "search_text",
  ]);
  try {
    await createSession(window, `e2e-list-${Date.now()}`);
    await sendMessage(
      window,
      "Use only the builtin list_dir tool with path \".\". Then reply with exactly: E2E_LIST_OK",
    );
    await waitForToolCard(window, "list_dir");
    await waitForRunStatus(window, "completed");

    await createSession(window, `e2e-search-${Date.now()}`);
    await sendMessage(
      window,
      "Use only the builtin search_text tool to search for agent2026. Then reply with exactly: E2E_SEARCH_OK",
    );
    await waitForToolCard(window, "search_text");
    await waitForRunStatus(window, "completed");
  } finally {
    await putServerConfig(window, original);
  }
});

test("picks workspace files into the composer", async () => {
  const workspaceRoot = await getWorkspaceDefaultPath(window);
  const fixtures = writeCompareFixtures(workspaceRoot);
  try {
    await createSession(window, `e2e-pick-${Date.now()}`);
    await stubOpenFiles(app, [fixtures.oldAbs, fixtures.newAbs]);
    await window.locator("[data-composer-pick-files]").click();
    await expect(window.locator("[data-composer-input]")).toHaveValue(
      `${fixtures.oldPath} ${fixtures.newPath}`,
    );
  } finally {
    removeCompareFixtures(workspaceRoot);
  }
});

test("opens a stored report, preview, and same version after reload", async () => {
  const workspaceRoot = await getWorkspaceDefaultPath(window);
  const fixtures = writeCompareFixtures(workspaceRoot);
  try {
    const sessionId = await createSession(window, `e2e-report-${Date.now()}`);
    const refs = appendReportHistory(sessionId, fixtures);
    await reselectSession(window, sessionId);

    await expect(window.locator("[data-chat-pane]")).toHaveAttribute(
      "data-workbench-view",
      "result",
    );
    await expect(window.locator("[data-result-pane]")).toBeVisible();
    await expect(window.locator("[data-diff-report]")).toContainText("找出权限变化");
    const versionText = await window
      .locator("[data-diff-report]")
      .locator("text=版本")
      .innerText();
    expect(versionText).toMatch(/版本 rep_/);

    await window.locator(`[data-evidence-cite="${refs.oldSourceId}"]`).click();
    await expect(window.locator("[data-evidence-sidebar]")).toBeVisible();
    await expect(window.locator("[data-evidence-preview]")).toContainText(
      "旧权限：默认放行",
    );
    await expect(window.locator("[data-evidence-stale]")).toHaveCount(0);
    await window.locator("[data-evidence-sidebar]").getByRole("button", { name: "关闭" }).click();
    await expect(window.locator("[data-evidence-sidebar]")).toHaveCount(0);

    await window.locator("[data-view-chat]").click();
    await expect(window.locator("[data-chat-pane]")).toHaveAttribute(
      "data-workbench-view",
      "chat",
    );
    await expect(window.locator("[data-composer-input]")).toBeEnabled();
    await window.locator("[data-composer-input]").fill("keep typing");
    await window.locator("[data-view-result]").click();
    await expect(window.locator("[data-result-pane]")).toBeVisible();

    await window.locator("[data-report-preview]").click();
    await expect(window.locator("[data-report-markdown]")).toContainText("比对报告");
    await expect(window.locator("[data-report-markdown]")).not.toContainText("<script>");

    await window.locator("[data-report-copy]").click();
    await expect(window.locator("[data-result-pane]")).toContainText("已复制报告");

    const exportPath = join(tmpdir(), `e2e-report-${Date.now()}.md`);
    await stubSaveDialog(app, exportPath, "allow");
    await window.locator("[data-report-export]").click();
    await expect(window.locator("[data-result-pane]")).toContainText("已导出报告");
    const exported = readFileSync(exportPath, "utf8");
    expect(exported).toContain("找出权限变化");
    expect(exported).toContain(fixtures.oldPath);
    expect(exported).not.toMatch(/[A-Za-z]:\\/);

    writeFileSync(exportPath, "old-export", "utf8");
    await stubSaveDialog(app, exportPath, "deny");
    await window.locator("[data-report-export]").click();
    expect(readFileSync(exportPath, "utf8")).toBe("old-export");

    await stubSaveDialog(app, exportPath, "allow");
    await window.locator("[data-report-export]").click();
    await expect(window.locator("[data-result-pane]")).toContainText("已导出报告");
    expect(readFileSync(exportPath, "utf8")).toContain("找出权限变化");

    const otherId = await createSession(window, `e2e-report-other-${Date.now()}`);
    await reselectSession(window, sessionId);
    await expect(window.locator("[data-diff-report]")).toContainText(versionText);
    expect(otherId).not.toBe(sessionId);
    expect(existsSync(exportPath)).toBe(true);
  } finally {
    removeCompareFixtures(workspaceRoot);
  }
});

test("marks a changed evidence citation as stale", async () => {
  const workspaceRoot = await getWorkspaceDefaultPath(window);
  const fixtures = writeCompareFixtures(workspaceRoot);
  try {
    const sessionId = await createSession(window, `e2e-stale-${Date.now()}`);
    const refs = appendReportHistory(sessionId, { ...fixtures, stale: true });
    await reselectSession(window, sessionId);
    await window.locator(`[data-evidence-cite="${refs.oldSourceId}"]`).click();
    await expect(window.locator("[data-evidence-stale]")).toContainText("引用已过期");
    await expect(window.locator("[data-evidence-preview]")).toContainText(
      "旧权限：默认放行",
    );
  } finally {
    removeCompareFixtures(workspaceRoot);
  }
});

test("blocks compare runs when required tools are missing", async () => {
  const original = await getServerConfig(window);
  try {
    const agents = original.agents as {
      default: { tools: { builtin: string[] } };
    };
    await putServerConfig(window, {
      ...original,
      agents: {
        ...agents,
        default: {
          ...agents.default,
          tools: {
            ...agents.default.tools,
            builtin: ["http_fetch"],
          },
        },
      },
    });
    await createSession(window, `e2e-missing-tools-${Date.now()}`);
    await sendMessage(window, "比较 old.md 和 new.md 的差异");
    await expect(window.locator('[data-message-kind="error"]')).toContainText(
      "比对缺少工具",
    );
    await waitForRunStatus(window, "error");
  } finally {
    await putServerConfig(window, original);
  }
});

test("memory page is reachable", async () => {
  await setPermissionMode(window, "default");
  await window.locator('[data-nav="记忆系统"]').click();
  await expect(window.getByRole("heading", { name: "记忆系统" })).toBeVisible();
  await expect(window.locator("body")).toContainText(
    /OpenViking 未就绪|搜索|记忆/,
  );
  await openWorkbench(window);
});
