import { expect, test } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendReportHistory, createSession, getServerAuth, getServerConfig, putServerConfig, launchWorkbench, reselectSession, sendMessage,
  setPermissionMode, stubSaveDialog, waitForRunStatus, writeCompareFixtures,
} from "./helpers";

declare global {
  interface Window {
    audit: { sent: string[]; opens: number; socket: WebSocket | null; drop: string };
  }
}

test.use({ trace: "off" });

test("desktop review with isolated server and workspace", async ({}, info) => {
  const home = mkdtempSync(join(tmpdir(), "desk-review-"));
  const workspace = join(home, "sample");
  mkdirSync(workspace);
  writeFileSync(join(workspace, "check.txt"), "CODE-67125");
  const { app, window: page } = await launchWorkbench({ home, workspace });
  const shot = async (name: string) => {
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(name + ".png") });
    const issues = await page.evaluate(() => Array.from(document.querySelectorAll("main *,aside *"))
      .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 4 && getComputedStyle(el).overflowX === "visible")
      .map(el => el.className.toString().slice(0, 46)).slice(0,6));
    if (issues.length) console.log(name, issues);
  };
  page.setDefaultTimeout(8000);
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await shot("start");
    await page.click("[data-session-show-archived]");
    await expect(page.locator("[data-session-show-archived]")).toHaveAttribute("aria-pressed", "true");
    await shot("archive");
    await page.click("[data-session-show-archived]");
    const b = await createSession(page, "历史任务");
    appendReportHistory(b, writeCompareFixtures(workspace), home);
    const a = await createSession(page, "检查文件");
    for (const name of ["工具市场", "记忆系统", "设置"]) {
      await page.click('[data-nav="' + name + '"]');
      await shot(name);
      await page.setViewportSize({ width: 720, height: 480 });
      await shot(name + "-small");
      if (name === "设置") {
        await page.getByLabel("切换设置分类").selectOption("section-about");
        await expect(page.locator("#section-about")).toBeVisible();
      }
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    await expect(page.locator("[data-settings-nav]")).toHaveCount(9);
    for (const tab of await page.locator("[data-settings-nav]").all()) {
      await tab.click();
      if (await tab.getAttribute("data-settings-nav") === "section-advanced") {
        await page.getByRole("button", { name: "刷新数据去向" }).click();
        await expect(page.locator("[data-privacy-destinations] li").first()).toBeVisible();
      }
      if (await tab.getAttribute("data-settings-nav") === "section-about") {
        await page.getByRole("button", { name: "重新检查本地服务" }).click();
        await expect(page.locator("#section-about")).toContainText("正常");
      }
      await shot((await tab.getAttribute("data-settings-nav"))!);
    }
    await page.click("[data-toggle-layout]");
    await expect(page.locator(".app-shell")).toBeVisible();
    await page.click("[data-toggle-layout]");
    await expect(page.locator(".desk")).toBeVisible();
    await page.getByRole("button", {name: "使用帮助"}).click();
    await shot("help");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("Control+k");
    await expect(page.locator(".desk-results")).toBeVisible();
    await shot("search");
    await page.locator(".desk-search:visible").last().fill("绝不会匹配的标题");
    await expect(page.locator(".desk-results")).toContainText("未找到匹配");
    await page.keyboard.press("Escape");
    const id = await createSession(page, "版本对比");
    const refs = appendReportHistory(id, writeCompareFixtures(workspace), home);
    await reselectSession(page, id);
    await page.click('[data-evidence-cite="' + refs.oldSourceId + '"]');
    await expect(page.locator("[data-evidence-preview]")).toContainText("旧权限：默认放行");
    await shot("evidence");
    await page.keyboard.press("Escape");
    const file = join(workspace, "report.md");
    await stubSaveDialog(app, file);
    await page.click("[data-report-export]");
    await expect.poll(() => existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("找出权限变化");
    await shot("report");
    await stubSaveDialog(app, file, "deny");
    writeFileSync(file, "上一个版本");
    await page.click("[data-report-export]");
    await expect(page.getByText("已导出报告")).toHaveCount(0);
    expect(readFileSync(file, "utf8")).toBe("上一个版本");
    await page.addInitScript(() => {
      const audit = { sent: [] as string[], opens: 0, socket: null as WebSocket | null, drop: "" };
      Object.assign(window, { audit });
      window.WebSocket = class extends WebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          audit.socket = this;
          this.addEventListener("open", () => audit.opens++);
        }
        send(data: string) {
          const { type } = JSON.parse(data);
          audit.sent.push(type);
          super.send(data);
          if (type === audit.drop) this.close();
        }
      };
    });
    const model = process.env.AGENT2026_REVIEW_MODEL;
    if (model) {
      const cfg = await getServerConfig(page);
      (cfg.providers as {entries:{openai:{models:string[]}}}).entries.openai.models = [model];
      (cfg.agents as {default:{model:string}}).default.model = "openai/" + model;
      await putServerConfig(page, cfg);
    }
    await page.reload();
    await reselectSession(page, a);
    const input = page.locator("[data-composer-input]");
    await input.fill("保留离线草稿");
    await page.evaluate(() => {
      window.audit.socket!.close();
      document.querySelector<HTMLButtonElement>("[data-composer-send]")!.click();
    });
    await expect(page.locator("[data-app-error]")).toContainText("连接尚未就绪");
    await page.waitForFunction(() => window.audit.opens >= 2);
    await expect(input).toHaveValue("保留离线草稿");
    expect(await page.evaluate(() => window.audit.sent)).toEqual([]);
    if (process.env.AGENT2026_LIVE_REVIEW !== "1") return;
    await setPermissionMode(page, "ask_all");
    await reselectSession(page, a);
    await sendMessage(page, "请仅调用一次 read_file 读取 check.txt，只回复其中的代码。");
    const pending = page.locator('[data-permission-status="pending"]');
    await expect(pending.or(page.locator('[data-app-error], [data-message-kind="error"]')).first()).toBeVisible({timeout: 60000});
    await expect(pending.locator("[data-permission-target]")).toContainText("check.txt");
    await shot("approval");
    await page.click('[data-session-id="' + b + '"]');
    await expect(page.locator(".read-only")).toContainText("e2e-compare-old.md");
    await shot("history");
    await page.click(".read-only .back-link");
    await expect(page.locator("[data-chat-pane]")).toHaveAttribute("data-active-session", a);
    await pending.locator('[data-permission-action="allow"]').click();
    await waitForRunStatus(page, "completed");
    await expect(page.locator('[data-message-kind="assistant"]').last()).toContainText("CODE-67125");
    await expect(page.locator("[data-tool-card]")).toHaveCount(1);
    await expect(page.locator("[data-permission-action]")).toHaveCount(0);
    await shot("done");
    await page.click("[data-trace-toggle]");
    await expect(page.locator("[data-trace-panel]")).toContainText("read_file");
    await shot("trace");
    await page.keyboard.press("Escape");
    await createSession(page, "测试停止");
    await sendMessage(page, "只调用 read_file 读取 check.txt 并返回结果。");
    await expect(pending).toBeVisible({timeout: 45000});
    await page.click("[data-stop-run]");
    await waitForRunStatus(page, "stopped", 10000);
    await expect(pending).toHaveCount(0);
    await shot("stopped");
    const interrupted = await createSession(page, "断线核对");
    await sendMessage(page, "请仅调用一次 read_file 读取 check.txt，只回复其中的代码。");
    await expect(pending.locator("[data-permission-target]")).toContainText("check.txt", {timeout: 45000});
    await page.evaluate(() => { window.audit.drop = "permission_response"; });
    await pending.locator('[data-permission-action="allow"]').click();
    await page.waitForFunction(() => window.audit.opens >= 3);
    await expect(page.locator("[data-app-error]")).toContainText("操作结果待确认");
    await shot("reconnected");
    const sent: string[] = await page.evaluate(() => window.audit.sent);
    expect(sent.filter(t => t === "permission_response")).toHaveLength(2);
    expect(sent.filter(t => t === "run")).toHaveLength(3);
    await expect(pending).toHaveCount(0);
    const auth = await getServerAuth(page);
    for (const [session, count] of [[a, 1], [b, 0], [interrupted, 1]] as const) {
      const response = await fetch(auth.baseUrl + "/sessions/" + session + "/runs", {
        headers: { Authorization: "Bearer " + auth.token },
      });
      expect((await response.json()).runs).toHaveLength(count);
    }
    await setPermissionMode(page, "default");
    await createSession(page, "核对权限变化");
    await sendMessage(page, [
      "请比较 e2e-compare-old.md 和 e2e-compare-new.md 中的权限变化。只用 read_file 分别读取两个文件。",
      "最后输出一个 diff-report 代码块，包含以下 JSON，请将占位内容替换为真实数据，sourceId 使用工具返回的 EVIDENCE。",
      '{"goal":"核对权限变化","coverage":[{"path":"旧文件名","complete":true,"sourceId":"旧ID"},{"path":"新文件名","complete":true,"sourceId":"新ID"}],"diffs":[{"id":"d1","summary":"实际变化","old":{"sourceId":"旧ID"},"new":{"sourceId":"新ID"}}],"pending":[],"next":[]}',
    ].join("\n"));
    await waitForRunStatus(page, "completed");
    await expect(page.locator("[data-diff-report]")).toBeVisible();
    for (const [label, text] of [["旧文", "默认放行"], ["新文", "逐次确认"]]) {
      await page.locator("[data-evidence-cite]").filter({ hasText: label }).first().click();
      await expect(page.locator("[data-evidence-preview]")).toContainText(text);
      await expect(page.locator("[data-evidence-stale]")).toHaveCount(0);
      await shot("live-" + label);
      await page.keyboard.press("Escape");
    }
    const liveFile = join(workspace, "live.md");
    await stubSaveDialog(app, liveFile);
    await page.click("[data-report-export]");
    await expect.poll(() => existsSync(liveFile)).toBe(true);
    const markdown = readFileSync(liveFile, "utf8");
    expect(markdown).toContain("e2e-compare-old.md");
    expect(markdown).toContain("e2e-compare-new.md");
    expect(markdown).not.toContain(home);
  } catch (error) {
    await shot("failure");
    throw error;
  } finally {
    await app.close();
  }
});
