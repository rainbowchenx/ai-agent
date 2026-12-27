export type WindowMaterial = "mica" | "vibrancy" | "none";
export type NativeThemeMode = "light" | "dark" | "system";

export type AgentDesktopApi = {
  getServerBaseUrl: () => Promise<string>;
  getServerAuth: () => Promise<{
    baseUrl: string;
    token: string;
    instanceId: string;
  }>;
  pickWorkspaceDirectory: () => Promise<string | null>;
  getWindowMaterial: () => Promise<WindowMaterial>;
  setNativeTheme: (mode: NativeThemeMode) => Promise<void>;
};

declare global {
  interface Window {
    agentDesktop: AgentDesktopApi;
  }
}

export {};
