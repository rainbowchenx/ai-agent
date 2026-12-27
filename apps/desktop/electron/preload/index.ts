import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("agentDesktop", {
  getServerBaseUrl: (): Promise<string> => ipcRenderer.invoke("server:getBaseUrl"),
  getWindowMaterial: (): Promise<"mica" | "vibrancy" | "none"> =>
    ipcRenderer.invoke("window:getMaterial"),
  setNativeTheme: (mode: "light" | "dark" | "system"): Promise<void> =>
    ipcRenderer.invoke("window:setTheme", mode),
});
