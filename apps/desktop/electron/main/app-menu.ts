import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from "electron";

export type MenuCommand =
  | "new-session"
  | "stop-run"
  | "toggle-sidebar"
  | "open-settings";

function send(command: MenuCommand): void {
  const win =
    BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  win?.webContents.send("menu:command", command);
}

export function installAppMenu(): void {
  const isMac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" as const, label: "关于" },
              { type: "separator" as const },
              {
                label: "设置…",
                accelerator: "CmdOrCtrl+,",
                click: () => send("open-settings"),
              },
              { type: "separator" as const },
              { role: "hide" as const, label: "隐藏" },
              { role: "quit" as const, label: "退出" },
            ],
          },
        ]
      : []),
    {
      label: "文件",
      submenu: [
        {
          label: "新建会话",
          accelerator: "CmdOrCtrl+N",
          click: () => send("new-session"),
        },
        ...(isMac
          ? []
          : [
              { type: "separator" as const },
              {
                label: "设置",
                accelerator: "CmdOrCtrl+,",
                click: () => send("open-settings"),
              },
              { type: "separator" as const },
              { role: "quit" as const, label: "退出" },
            ]),
      ],
    },
    {
      label: "编辑",
      submenu: [
        { role: "undo", label: "撤销" },
        { role: "redo", label: "重做" },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "复制" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选" },
      ],
    },
    {
      label: "显示",
      submenu: [
        {
          label: "显示或隐藏侧栏",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => send("toggle-sidebar"),
        },
        { role: "togglefullscreen", label: "全屏" },
      ],
    },
    {
      label: "运行",
      submenu: [
        {
          label: "停止",
          accelerator: "CmdOrCtrl+.",
          click: () => send("stop-run"),
        },
      ],
    },
    {
      label: "窗口",
      submenu: [
        { role: "minimize", label: "最小化" },
        { role: "close", label: "关闭" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
