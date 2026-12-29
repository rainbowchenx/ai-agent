import { useEffect, useState } from "react";
import { GlassSystemProvider } from "open-glass-ui";
import { AppShell } from "@/components/layout/app-shell";
import { ComingSoonPage } from "@/components/layout/coming-soon-page";
import { PackageMarketPage } from "@/components/packages/package-market-page";
import { MemoryBrowserPage } from "@/components/memory/memory-browser-page";
import { SettingsPage } from "@/components/settings/settings-page";
import { Workbench } from "@/components/chat/workbench";
import { useSessionStore } from "@/stores/session-store";
import { useUiStore } from "@/stores/ui-store";

export function App() {
  const init = useSessionStore((s) => s.init);
  const view = useUiStore((s) => s.view);
  const theme = useUiStore((s) => s.theme);
  const setView = useUiStore((s) => s.setView);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const hydrateTheme = useUiStore((s) => s.hydrateTheme);
  const hydrateWindowChrome = useUiStore((s) => s.hydrateWindowChrome);
  const createAndSelect = useSessionStore((s) => s.createAndSelect);
  const stopCurrentRun = useSessionStore((s) => s.stopCurrentRun);
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const resolvedTheme =
    theme === "system" ? (systemDark ? "dark" : "light") : theme;

  useEffect(() => {
    hydrateTheme();
    void hydrateWindowChrome();
    void init();
  }, [hydrateTheme, hydrateWindowChrome, init]);

  useEffect(() => {
    if (theme !== "system") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      setSystemDark(media.matches);
      hydrateTheme();
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [theme, hydrateTheme]);

  useEffect(() => {
    const subscribe = window.agentDesktop?.onMenuCommand;
    if (!subscribe) {
      return;
    }
    return subscribe((command) => {
      if (command === "open-settings") {
        setView("settings");
      }
      if (command === "toggle-sidebar") {
        toggleSidebar();
      }
      if (command === "new-session") {
        setView("workbench");
        void createAndSelect();
      }
      if (command === "stop-run") {
        void stopCurrentRun();
      }
    });
  }, [createAndSelect, setView, stopCurrentRun, toggleSidebar]);

  return (
    <GlassSystemProvider
      renderer="css"
      toasts={false}
      theme={{
        className: "ogui-app",
        appearance: theme,
        defaultAppearance: resolvedTheme,
        theme: {
          accent: "#007aff",
          radius: "soft",
          glass: {
            blur: 0.7,
            opacity: 0.48,
            brightness: 1.06,
            saturation: 1.18,
            highlight: 0.85,
            lensing: 0.7,
          },
        },
      }}
    >
      <AppShell>
        <div className="view-stage" data-view={view} key={view}>
          {view === "settings" ? (
            <SettingsPage />
          ) : view === "memory" ? (
            <MemoryBrowserPage />
          ) : view === "tools" ? (
            <PackageMarketPage />
          ) : view === "history" ? (
            <ComingSoonPage title="任务历史" />
          ) : view === "help" ? (
            <ComingSoonPage title="帮助/文档" />
          ) : (
            <Workbench />
          )}
        </div>
      </AppShell>
    </GlassSystemProvider>
  );
}
