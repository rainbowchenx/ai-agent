import { useEffect } from "react";
import { GlassSystemProvider } from "open-glass-ui";
import { AppShell } from "@/components/layout/app-shell";
import { ComingSoonPage } from "@/components/layout/coming-soon-page";
import { MemoryBrowserPage } from "@/components/memory/memory-browser-page";
import { SettingsPage } from "@/components/settings/settings-page";
import { Workbench } from "@/components/chat/workbench";
import { useSessionStore } from "@/stores/session-store";
import { useUiStore } from "@/stores/ui-store";

export function App() {
  const init = useSessionStore((s) => s.init);
  const view = useUiStore((s) => s.view);
  const theme = useUiStore((s) => s.theme);
  const hydrateTheme = useUiStore((s) => s.hydrateTheme);
  const hydrateWindowChrome = useUiStore((s) => s.hydrateWindowChrome);

  useEffect(() => {
    hydrateTheme();
    void hydrateWindowChrome();
    void init();
  }, [hydrateTheme, hydrateWindowChrome, init]);

  return (
    <GlassSystemProvider
      renderer="css"
      toasts={false}
      theme={{
        className: "ogui-app",
        appearance: theme,
        defaultAppearance: "dark",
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
            <ComingSoonPage title="工具市场" />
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
