// Run from apps/desktop. No preload, user profile, API keys or real server.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { _electron, expect } from "@playwright/test";

const output = mkdtempSync(join(tmpdir(), "agent-workbench-"));
console.log("Screenshots:", output);
await build({
  configFile: false,
  envFile: false,
  base: "./",
  logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  plugins: [
    react(),
    tailwind(),
    {
      name: "isolated-workbench-fixtures",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith("/src/main.tsx")) return;
        return (
          code +
          `
        import { useSessionStore as store } from "@/stores/session-store";
        import { useUiStore as ui } from "@/stores/ui-store";
        import { defaultAppConfig } from "@agent2026/shared";
        window.fixture = {store, ui};
        window.fetch = async (input) => {
          const url = String(input);
          if (url.endsWith("/runs")) return Response.json({runs:[]});
          if (url.endsWith("/sessions/1")) return Response.json({id:"1",messages:[]});
          if (url.endsWith("/sessions/0")) return Response.json({id:"0",messages:[]});
          return Response.json({error:"offline fixture"},{status:503});
        };
        const config = defaultAppConfig();
        const sessions = ["核对发布说明中的权限变化", "整理本周工作记录"].map((title, index) => ({
          title, id: String(index), workspaceBound: true, workspaceRoot: "D:/设计工作台", updatedAt: Date.now(),
        }));
        const run = { ...store.getState().run, sessionId: "0", items: [
          {kind:"user",id:"q",content:"比较两份发布说明，列出需要我确认的权限变化。"},
          {kind:"assistant",id:"a",content:["## 两项变化，需要确认共享目录范围", "", "**新增文件夹读取权限**",
            "", "新版允许读取用户选定的目录，但没有说明是否包含团队共享目录。建议发布前补充边界说明。",
            "", "**移除后台同步权限**", "", "同步操作改为由用户主动触发。旧版的后台同步授权不再需要。"].join(String.fromCharCode(10))}
        ]};
        store.setState({init:async()=>{}, selectedSessionId:"0", sessions, run, config,
          modelCapabilities:[{ref:config.agents.default.model,reasoning:true,input:["text","image"],contextWindow:128000}]});
      `
        );
      },
    },
  ],
  build: { outDir: output, emptyOutDir: false },
});
const entry = join(output, "fixture.cjs");
writeFileSync(
  entry,
  `
  const {app, BrowserWindow, session} = require("electron");
  app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*"]},(_,done)=>done({cancel:true}));
    const win = new BrowserWindow({width:1280,height:720,useContentSize:true,show:false,webPreferences:{backgroundThrottling:false}});
    win.removeMenu();
    win.loadFile(require("node:path").join(__dirname,"index.html"));
  });
`,
);
const app = await _electron.launch({ args: [entry, "--user-data-dir=" + join(output, "profile")] });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name) => page.screenshot({ path: join(output, name + ".png") });
  const input = page.locator("[data-composer-input]");
  await expect(input).toBeVisible();
  await page.waitForTimeout(300);

  await shot("start");
  await input.fill("保留草稿");
  await page.click('[data-nav="设置"]');
  await shot("settings");
  await page.fill("[aria-label=查找设置分类]", "外观");
  await page.keyboard.press("Enter");
  await expect(page.locator("#section-appearance")).toBeVisible();
  await expect(page.locator("#section-models")).toBeHidden();
  await page.click('[data-nav="工具市场"]');
  await expect(page.locator("[data-package-search]")).toBeVisible();
  await page.click('[data-nav="记忆系统"]');
  await expect(page.locator(".memory-browser")).toBeVisible();
  await page.click('[data-nav="工作台"]');
  await expect(input).toHaveValue("保留草稿");
  await page.locator('[data-session-id="0"]').click({ button: "right" });
  await expect(page.locator("[data-session-menu]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-session-menu]")).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(page.locator(".desk-results")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  await page.keyboard.press("Control+f");
  await page.fill(".thread-find input", "后台同步");
  await expect(page.locator("[data-match]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.click("[data-trace-toggle]");
  await page.waitForTimeout(350);
  await shot("trace");
  await page.keyboard.press("Escape");
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1160, 660],
    [1159, 660],
    [960, 600],
    [720, 480],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
    const send = page.locator("[data-composer-send]");
    await send.click({ trial: true });
    const box = await send.boundingBox();
    console.log(width, box);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.click("[data-trace-toggle]");
    await expect(page.locator("[data-trace-close]")).toBeVisible();
    if (width === 720) {
      await page.waitForTimeout(400);
      await shot("drawer");
    }
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-trace-panel]")).toHaveCount(0);
    await expect(input).toHaveValue("保留草稿");
  }
  await shot("small");
  await page.click(".reasoning summary");
  await expect(page.locator("[data-compact-context]")).toBeDisabled();
  await expect(page.locator("[data-context-window]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".model-options")).toBeHidden();
  await page.click("[data-sidebar-toggle]");
  await expect(page.locator("[data-session-list]")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const { store, ui } = window.fixture;
    ui.getState().setTheme("dark");
    const run = store.getState().run;
    store.setState({
      run: {
        ...run,
        status: "running",
        runId: "a",
        items: [
          ...Array.from({ length: 80 }, (_, i) => ({
            kind: "user",
            id: String(i),
            content: "历史消息 " + i,
          })),
          {
            kind: "permission",
            id: "p",
            requestId: "p",
            toolName: "read_file",
            status: "pending",
            arguments: { path: "release.md" },
          },
        ],
      },
    });
  });
  await page.waitForTimeout(180);
  await shot("pending");
  await page.locator("[data-stop-run]").click({ trial: true });
  await page.evaluate(() => {
    document.querySelector(".thread-scroll").scrollTop = 20;
  });
  await expect(page.locator(".jump-end")).toBeVisible();
  await page.evaluate(() => {
    const { store } = window.fixture;
    const run = store.getState().run;
    store.setState({
      run: {
        ...run,
        items: [...run.items, { kind: "assistant", content: "追加输出", id: "last" }],
      },
    });
  });
  expect(await page.locator(".thread-scroll").evaluate((el) => el.scrollTop)).toBeLessThan(100);
  await page.click(".jump-end");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.click('[data-session-id="1"]');
  await expect(page.locator(".read-only")).toBeVisible();
  await page.click(".read-only .back-link");
  await expect(input).toHaveValue("保留草稿");
  await expect(page.locator("[data-permission-status=pending]")).toBeVisible();
  await page.evaluate(() => {
    const { store, ui } = window.fixture;
    ui.getState().setTheme("light");
    const ref = {
      sourceId: "src-demo",
      path: "release-1.8.md",
      startLine: 24,
      endLine: 26,
      version: "example",
      complete: true,
      excerpt: "应用可读取用户选定的文件夹及其子目录。读取范围由本次授权决定。",
    };
    store.setState({
      run: { ...store.getState().run, status: "completed", items: [] },
      mainView: "result",
      evidence: [ref],
      report: {
        goal: "核对发布说明中的权限变化",
        version: "rep_demo",
        coverage: [ref],
        diffs: [
          {
            id: "1",
            summary: "新增文件夹读取权限",
            new: ref,
            status: "inferred",
            impact: "目录范围可能包含共享文件夹，需要确认。",
          },
        ],
        pending: ["与产品负责人确认共享目录的范围"],
        next: [],
      },
      openEvidencePreview: async () => store.setState({ preview: { ...ref, stale: true } }),
    });
  });
  await page.click("[data-evidence-cite]");
  await expect(page.locator("[data-evidence-stale]")).toBeVisible();
  await page.waitForTimeout(400);
  await shot("evidence");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-evidence-cite]")).toBeFocused();
  await page.click('[data-nav="设置"]');
  await page.click("[data-toggle-layout]");
  await expect(page.locator(".app-shell")).toBeVisible();
  await page.click("[data-toggle-layout]");
  await expect(page.locator(".desk")).toBeVisible();
  await page.click('[data-nav="工作台"]');
  await expect(input).toHaveValue("保留草稿");
  await page.click('[data-session-id="1"]');
  await expect(input).toHaveValue("");
  await input.fill("第二份草稿");
  await page.click('[data-session-id="0"]');
  await expect(input).toHaveValue("保留草稿");
  await page.click('[data-session-id="1"]');
  await expect(input).toHaveValue("第二份草稿");
  await page.evaluate(() => {
    const { store } = window.fixture;
    store.setState({
      run: {
        ...store.getState().run,
        items: Array.from({ length: 1000 }, (_, i) => ({
          kind: "assistant",
          id: "history" + i,
          content: "### 第 " + i + " 条记录\\n核对工作区文件，保留部分结果。",
        })),
      },
    });
  });
  await expect(page.locator("[data-message-kind=assistant]")).toHaveCount(1000);
  await input.fill("长会话仍可输入");
  await expect(input).toHaveValue("长会话仍可输入");
  await page.evaluate(() => {
    const { store } = window.fixture;
    store.setState({ run: { ...store.getState().run, status: "error", items: [
      { kind: "error", id: "bad-model", message: "400: The supported API model names are example" },
    ] } });
  });
  await page.getByRole("button", { name: "打开模型设置" }).click();
  await expect(page.locator("#section-models")).toBeVisible();
  await page.click('[data-nav="工作台"]');
  await expect(input).toHaveValue("长会话仍可输入");
  expect(errors).toEqual([]);
  console.log("Workbench checks passed");
} finally {
  await app.close();
}
