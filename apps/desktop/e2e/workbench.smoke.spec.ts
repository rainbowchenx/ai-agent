import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import {
  appendThinkingHistory,
  appendTurnHistory,
  appendUsageHistory,
  createSession,
  expandToolCard,
  getServerBaseUrl,
  launchWorkbench,
  openWorkbench,
  restoreDefaultPermissions,
  chooseGlassOption,
  reselectSession,
  sendMessage,
  setPermissionMode,
  waitForRunStatus,
  waitForToolCard,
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
  await createSession(window, `e2e-trace-narrow-${Date.now()}`);
  await window.locator("[data-trace-toggle]").click();
  await expect(window.locator("[data-trace-panel]")).toBeVisible();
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
  await expect(window.locator("[data-chat-pane]")).toContainText(sessionId);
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
    "Write a very long essay about the history of computing, at least 2000 words, with many sections.",
  );
  await waitForRunStatus(window, "running", 30_000);
  await expect(window.locator("[data-stop-run]")).toBeEnabled();
  await window.locator("[data-stop-run]").click();
  await waitForRunStatus(window, "stopped", 30_000);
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
  appendTurnHistory(sessionId, 5);
  await reselectSession(window, sessionId);
  await expect(window.locator("[data-chat-list]")).toContainText("E2E_TURN_USER_5");
  await expect(window.locator("[data-compact-context]")).toBeVisible();
  await expect(window.locator("[data-continue-run]")).toHaveCount(0);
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
  await expect(window.locator("[data-chat-pane]")).toContainText(sessionId);
  await expect(window.locator("[data-chat-list]")).toContainText(
    "Instead reply with exactly: E2E_STEER_DONE",
  );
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
  await item.locator("xpath=ancestor::div[contains(@class,'session-row')]").locator("[data-session-rename]").click();
  await window.locator("[data-session-rename-input]").fill(renamed);
  await window.locator("[data-session-rename-input]").press("Enter");
  await expect(window.locator("[data-session-list]")).toContainText(renamed);
  await expect(
    window.locator(`[data-session-item][data-session-id="${sessionId}"]`),
  ).toContainText(renamed);
});

test("deletes a session after confirm", async () => {
  const title = `e2e-delete-${Date.now()}`;
  const sessionId = await createSession(window, title);
  const item = window.locator(
    `[data-session-item][data-session-id="${sessionId}"]`,
  );
  await item.hover();
  await item.locator("xpath=ancestor::div[contains(@class,'session-row')]").locator("[data-session-delete]").click();
  await expect(window.locator("[data-session-delete-confirm]")).toBeVisible();
  await window.locator("[data-session-delete-confirm]").click();
  await expect(
    window.locator(`[data-session-item][data-session-id="${sessionId}"]`),
  ).toHaveCount(0);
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
