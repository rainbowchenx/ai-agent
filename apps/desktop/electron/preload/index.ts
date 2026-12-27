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
  getWindowMaterial: (): Promise<"mica" | "vibrancy" | "none"> =>
    ipcRenderer.invoke("window:getMaterial"),
  setNativeTheme: (mode: "light" | "dark" | "system"): Promise<void> =>
    ipcRenderer.invoke("window:setTheme", mode),
});
