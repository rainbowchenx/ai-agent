import { useEffect } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { MemoryBrowserPage } from "@/components/memory/memory-browser-page";
import { SettingsPage } from "@/components/settings/settings-page";
import { Workbench } from "@/components/chat/workbench";
import { useSessionStore } from "@/stores/session-store";
import { useUiStore } from "@/stores/ui-store";

export function App() {
  const init = useSessionStore((s) => s.init);
  const view = useUiStore((s) => s.view);
  const hydrateTheme = useUiStore((s) => s.hydrateTheme);
  const hydrateWindowChrome = useUiStore((s) => s.hydrateWindowChrome);

  useEffect(() => {
    hydrateTheme();
    void hydrateWindowChrome();
    void init();
  }, [hydrateTheme, hydrateWindowChrome, init]);

  return (
    <AppShell>
      <div className="view-stage" data-view={view} key={view}>
        {view === "settings" ? (
          <SettingsPage />
        ) : view === "memory" ? (
          <MemoryBrowserPage />
        ) : (
          <Workbench />
        )}
      </div>
    </AppShell>
  );
}
