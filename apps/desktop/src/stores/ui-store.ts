import { create } from "zustand";

export type AppView =
  | "workbench"
  | "settings"
  | "memory"
  | "tools"
  | "history"
  | "help";
export type ThemeMode = "light" | "dark" | "system";
export type WindowMaterial = "mica" | "vibrancy" | "none";

const THEME_KEY = "agent2026.theme";

function resolveTheme(mode: ThemeMode): "light" | "dark" {
  if (mode === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return mode;
}

export function applyTheme(mode: ThemeMode): void {
  const resolved = resolveTheme(mode);
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.classList.toggle("light", resolved === "light");
  document.documentElement.dataset.theme = resolved;
  if (resolved === "dark") {
    document.documentElement.classList.add("dark");
    document.documentElement.classList.remove("light");
  } else {
    document.documentElement.classList.add("light");
    document.documentElement.classList.remove("dark");
  }
}

function applyWindowMaterial(material: WindowMaterial): void {
  document.documentElement.dataset.windowMaterial = material;
}

async function syncNativeTheme(mode: ThemeMode): Promise<void> {
  if (window.agentDesktop?.setNativeTheme) {
    await window.agentDesktop.setNativeTheme(mode);
  }
}

async function hydrateWindowMaterial(): Promise<void> {
  try {
    const material = window.agentDesktop?.getWindowMaterial
      ? await window.agentDesktop.getWindowMaterial()
      : "none";
    applyWindowMaterial(material);
  } catch {
    applyWindowMaterial("none");
  }
}

type UiStore = {
  modern: boolean;
  toggleLayout: () => void;
  drawer: boolean;
  closeDrawer: () => void;
  view: AppView;
  theme: ThemeMode;
  settingsSection: string;
  setView: (view: AppView) => void;
  setTheme: (theme: ThemeMode) => void;
  setSettingsSection: (id: string) => void;
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  hydrateTheme: () => void;
  hydrateWindowChrome: () => Promise<void>;
};

export const useUiStore = create<UiStore>((set) => ({
  modern: true,
  toggleLayout: () => set((state) => {
    localStorage.setItem("agent2026.layout", state.modern ? "classic" : "modern");
    return { modern: !state.modern, drawer: false, sidebarOpen: true };
  }),
  drawer: false,
  closeDrawer: () => set({ drawer: false }),
  view: "workbench",
  theme: "system",
  settingsSection: "provider",
  sidebarOpen: true,
  setView: (view) => set({ view, drawer: false }),
  setTheme: (theme) => {
    localStorage.setItem(THEME_KEY, theme);
    applyTheme(theme);
    set({ theme });
    void syncNativeTheme(theme).then(() => {
      applyTheme(theme);
    });
  },
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  toggleSidebar: () => set((state) => state.modern && window.matchMedia("(max-width: 959px)").matches
    ? { drawer: !state.drawer }
    : { sidebarOpen: !state.sidebarOpen }),
  hydrateTheme: () => {
    set({ modern: localStorage.getItem("agent2026.layout") !== "classic" });
    const raw = localStorage.getItem(THEME_KEY) as ThemeMode | null;
    const theme =
      raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
    applyTheme(theme);
    set({ theme });
  },
  hydrateWindowChrome: async () => {
    const theme = useUiStore.getState().theme;
    await syncNativeTheme(theme);
    applyTheme(theme);
    await hydrateWindowMaterial();
  },
}));
