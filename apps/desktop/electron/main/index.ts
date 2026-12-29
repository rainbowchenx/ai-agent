import { existsSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from "electron";
import { installAppMenu } from "./app-menu.js";
import { ServerManager, findRepoRoot } from "./server-manager.js";
import {
  resolveWindowMaterial,
  windowChromeOptions,
  type WindowMaterial,
} from "./window-material.js";

let manager: ServerManager | null = null;
let stopping = false;
let windowMaterial: WindowMaterial = "none";

function resolvePreloadPath(): string {
  const js = join(__dirname, "../preload/index.js");
  const mjs = join(__dirname, "../preload/index.mjs");
  return existsSync(js) ? js : mjs;
}

function createBrowserWindow(material: WindowMaterial): BrowserWindow {
  return new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    title: "agent2026",
    ...windowChromeOptions(material),
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
}

function createWindow(): BrowserWindow {
  const requested = resolveWindowMaterial({
    platform: process.platform,
    release: release(),
  });
  let win: BrowserWindow;
  try {
    win = createBrowserWindow(requested);
    windowMaterial = requested;
  } catch (err) {
    console.error("[desktop] window material failed, falling back", err);
    windowMaterial = "none";
    win = createBrowserWindow("none");
  }

  if (windowMaterial === "mica") {
    win.setBackgroundMaterial("mica");
    win.setBackgroundColor("#00000000");
  } else if (windowMaterial === "vibrancy") {
    win.setBackgroundColor("#00000000");
  }

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"));
  }

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    const allowed =
      url.startsWith("file:") ||
      Boolean(
        process.env.ELECTRON_RENDERER_URL &&
          url.startsWith(process.env.ELECTRON_RENDERER_URL),
      );
    if (!allowed) {
      event.preventDefault();
    }
  });

  return win;
}

async function stopServer(): Promise<void> {
  if (stopping) {
    return;
  }
  stopping = true;
  if (manager) {
    await manager.stop();
    manager = null;
  }
}

function resolveRepoRoot(): string {
  const starts = [app.getAppPath(), process.cwd()];
  for (const start of starts) {
    try {
      return findRepoRoot(start);
    } catch {
      // try the next candidate
    }
  }
  throw new Error("Cannot locate monorepo root for spawning the agent server");
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = "system";
  installAppMenu();

  const repoRoot = resolveRepoRoot();
  manager = new ServerManager({
    userDataDir: app.getPath("userData"),
    repoRoot,
    isDev: !app.isPackaged,
  });
  await manager.start();

  const assertTrustedSender = (event: Electron.IpcMainInvokeEvent): void => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      throw new Error("Untrusted IPC caller");
    }
  };

  ipcMain.handle("server:getBaseUrl", (event) => {
    assertTrustedSender(event);
    if (!manager) {
      throw new Error("Server manager is not running");
    }
    return manager.getBaseUrl();
  });

  ipcMain.handle("server:getAuth", (event) => {
    assertTrustedSender(event);
    if (!manager) {
      throw new Error("Server manager is not running");
    }
    return manager.getAuth();
  });

  ipcMain.handle("workspace:pickDirectory", async (event) => {
    assertTrustedSender(event);
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ["openDirectory"] })
      : await dialog.showOpenDialog({ properties: ["openDirectory"] });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle("workspace:pickFiles", async (event) => {
    assertTrustedSender(event);
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      properties: ["openFile", "multiSelections"] as Array<
        "openFile" | "multiSelections"
      >,
      filters: [{ name: "Text", extensions: ["txt", "md", "markdown"] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) {
      return [];
    }
    return result.filePaths;
  });

  ipcMain.handle("report:save", async (event, defaultName: unknown, content: unknown) => {
    assertTrustedSender(event);
    if (typeof defaultName !== "string" || typeof content !== "string") {
      throw new Error("invalid report export");
    }
    const win = BrowserWindow.fromWebContents(event.sender);
    const result = win
      ? await dialog.showSaveDialog(win, {
          defaultPath: defaultName,
          filters: [{ name: "Markdown", extensions: ["md"] }],
        })
      : await dialog.showSaveDialog({
          defaultPath: defaultName,
          filters: [{ name: "Markdown", extensions: ["md"] }],
        });
    if (result.canceled || !result.filePath) {
      return false;
    }
    if (existsSync(result.filePath)) {
      const confirm = win
        ? await dialog.showMessageBox(win, {
            type: "warning",
            buttons: ["取消", "覆盖"],
            defaultId: 0,
            cancelId: 0,
            message: "目标文件已存在，确认覆盖？",
          })
        : await dialog.showMessageBox({
            type: "warning",
            buttons: ["取消", "覆盖"],
            defaultId: 0,
            cancelId: 0,
            message: "目标文件已存在，确认覆盖？",
          });
      if (confirm.response !== 1) {
        return false;
      }
    }
    writeFileSync(result.filePath, content, "utf8");
    return true;
  });

  ipcMain.handle("window:getMaterial", (event) => {
    assertTrustedSender(event);
    return windowMaterial;
  });
  ipcMain.handle("window:setTheme", (event, mode: unknown) => {
    assertTrustedSender(event);
    if (mode === "light" || mode === "dark" || mode === "system") {
      nativeTheme.themeSource = mode;
    }
  });

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}).catch((err: unknown) => {
  console.error("[desktop] failed to start", err);
  app.quit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", (event) => {
  if (stopping) {
    return;
  }
  event.preventDefault();
  void stopServer().finally(() => {
    app.quit();
  });
});
