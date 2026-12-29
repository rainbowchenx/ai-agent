import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("agentDesktop", {
  getServerBaseUrl: (): Promise<string> => ipcRenderer.invoke("server:getBaseUrl"),
  getServerAuth: (): Promise<{
    baseUrl: string;
    token: string;
    instanceId: string;
  }> => ipcRenderer.invoke("server:getAuth"),
  pickWorkspaceDirectory: (): Promise<string | null> =>
    ipcRenderer.invoke("workspace:pickDirectory"),
  pickWorkspaceFiles: (): Promise<string[]> =>
    ipcRenderer.invoke("workspace:pickFiles"),
  saveReportFile: (defaultName: string, content: string): Promise<boolean> =>
    ipcRenderer.invoke("report:save", defaultName, content),
  getWindowMaterial: (): Promise<"mica" | "vibrancy" | "none"> =>
    ipcRenderer.invoke("window:getMaterial"),
  setNativeTheme: (mode: "light" | "dark" | "system"): Promise<void> =>
    ipcRenderer.invoke("window:setTheme", mode),
  onMenuCommand: (
    listener: (command: "new-session" | "stop-run" | "toggle-sidebar" | "open-settings") => void,
  ): (() => void) => {
    const wrapped = (
      _event: unknown,
      command: "new-session" | "stop-run" | "toggle-sidebar" | "open-settings",
    ) => {
      listener(command);
    };
    ipcRenderer.on("menu:command", wrapped);
    return () => {
      ipcRenderer.removeListener("menu:command", wrapped);
    };
  },
});
