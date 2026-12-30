import { test, expect } from "@playwright/test";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendThinkingHistory, createSession, launchWorkbench, reselectSession, stubOpenFiles } from "./helpers";

test.use({ trace: "off" });

test("P1 keeps edits and isolates attachments without sending to a model", async ({}, info) => {
  const home = mkdtempSync(join(tmpdir(), "desk-edit-"));
  const workspace = join(home, "sample");
  mkdirSync(workspace);
  const local = join(workspace, "notes.md");
  const outside = join(home, "outside.md");
  writeFileSync(local, "test");
  writeFileSync(outside, "outside");
  const { app, window: page } = await launchWorkbench({ home, workspace });
  page.setDefaultTimeout(7500);
  const shot = (name: string) => page.screenshot({ path: info.outputPath(name + ".png") });
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    const b = await createSession(page, "第二个会话");
    const a = await createSession(page, "整理工作区笔记");
    const timestamp = Date.now();
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    const messages = [
      { role: "user", content: "整理 notes.md，保留原始引用。", timestamp },
      { role: "assistant", api: "e2e", provider: "e2e", model: "e2e", usage,
        content: [{ type: "toolCall", id: "read-notes", name: "read_file", arguments: { path: "notes.md" } }],
        stopReason: "toolUse", timestamp },
      { role: "toolResult", toolName: "read_file", toolCallId: "read-notes", isError: false,
        content: [{ type: "text", text: "test" }], timestamp },
    ];
    for (const [i, message] of messages.entries()) {
      appendFileSync(join(home, ".agent2026", "pi-sessions", a + ".jsonl"),
        JSON.stringify({ type: "message", id: "sample-" + i, createdAt: new Date().toISOString(), message }) + "\n");
    }
    const code = "const files = ['notes.md'];\n\nconsole.log(files.length);";
    appendThinkingHistory(a, "", "## 工作区笔记\n本轮整理了以下内容。\n- 检查标题与日期\n- 保留原始引用\n示例代码\n```js\n" + code + "\n```", home);
    await reselectSession(page, a);
    await expect(page.locator(".code-sample code")).toHaveText(code);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => {
        document.body.dataset.copied = text;
      } } });
      window.confirm = (text) => {
        document.body.dataset.question = text;
        return false;
      };
    });
    await expect(page.locator(".tool-summary")).toContainText("notes.md");
    await page.click("[data-tool-card] button");
    await expect(page.locator("[data-tool-card] pre").last()).toContainText("test");
    await page.click("[data-tool-card] button");
    await page.click("[data-copy-code]");
    expect(await page.evaluate(() => document.body.dataset.copied)).toBe(code);
    const input = page.locator("[data-composer-input]");
    await input.fill("核对");
    await stubOpenFiles(app, [local]);
    await page.click("[data-composer-pick-files]");
    await expect(input).toHaveValue("核对 notes.md");
    await stubOpenFiles(app, [outside]);
    await page.click("[data-composer-pick-files]");
    await expect(page.locator("[data-app-error]")).toContainText("当前工作区");
    await expect(input).toHaveValue("核对 notes.md");
    await page.click("[data-app-error] button");
    const images = page.locator('[data-composer] input[type="file"]');
    const imagePath = join(process.cwd(), "../../docs/ui-renewal/p0-trace.png");
    await expect(page.locator("[data-composer-attach]")).toBeEnabled();
    await images.setInputFiles(imagePath);
    await expect(page.locator(".composer-preview img")).toHaveJSProperty("complete", true);
    await expect.poll(() => page.locator(".composer-preview img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await shot("conversation");
    await reselectSession(page, b);
    await expect(input).toHaveValue("");
    await expect(page.locator(".composer-preview")).toHaveCount(0);
    await reselectSession(page, a);
    await expect(input).toHaveValue("核对 notes.md");
    await page.getByRole("button", { name: "移除图片 p0-trace.png" }).click();
    await expect(page.locator(".composer-preview")).toHaveCount(0);
    // Hold a real file read until another session owns the composer.
    await page.evaluate(() => {
      const original = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        await new Promise<void>((resolve) => window.addEventListener("release-read", () => resolve(), { once: true }));
        try { return await original.call(this); }
        finally { document.body.dataset.read = "done"; }
      };
    });
    await images.setInputFiles(imagePath);
    await expect(page.locator("[data-composer-send]")).toBeDisabled();
    await reselectSession(page, b);
    await page.evaluate(() => window.dispatchEvent(new Event("release-read")));
    await page.waitForFunction(() => document.body.dataset.read === "done");
    await expect(input).toHaveValue("");
    await expect(page.locator(".composer-preview")).toHaveCount(0);
    await page.click('[data-nav="设置"]');
    await page.click('[data-settings-nav="section-agent"]');
    await page.fill("#system-prompt", "尚未保存的提示词");
    await page.click('[data-settings-nav="section-permissions"]');
    await page.fill("#allowlist", "read_file");
    await expect(page.locator("[data-settings-unsaved]")).toContainText("权限");
    await page.click("[data-settings-save-permissions]");
    await expect(page.locator("[data-settings-hint]")).toContainText("已保存");
    await expect(page.locator("[data-settings-unsaved]")).toHaveText("尚未保存 · Agent");
    await page.click('[data-session-id="' + a + '"]');
    expect(await page.evaluate(() => document.body.dataset.question)).toContain("Agent");
    await page.click("[data-toggle-layout]");
    await expect(page.locator(".desk")).toBeVisible();
    await page.click('[data-settings-nav="section-agent"]');
    await expect(page.locator("#system-prompt")).toHaveValue("尚未保存的提示词");
    await expect(page.locator("[data-settings-hint]")).toHaveCount(0);
    await shot("settings");
    await page.click("[data-settings-save-agent]");
    await expect(page.locator("[data-settings-unsaved]")).toHaveCount(0);
    await page.click('[data-nav="工作台"]');
    await expect(page.locator("[data-chat-pane]")).toHaveAttribute("data-active-session", b);
    await reselectSession(page, a);
    await expect(page.locator(".composer-preview")).toHaveCount(0);
    await page.setViewportSize({ width: 720, height: 480 });
    await input.fill("请继续核对这份笔记\n保留来源，标记待确认项。");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.locator("[data-composer-send]").click({trial: true});
    await shot("small");
  } catch (error) {
    await shot("failure");
    throw error;
  } finally {
    await app.close();
  }
});
