import { WorkShell } from "./work-shell";
import type { ReactNode } from "react";
import {
  Brain,
  HelpCircle,
  History,
  LayoutGrid,
  PanelLeft,
  Puzzle,
  Settings,
  Sparkles,
} from "lucide-react";
import { Glass } from "open-glass-ui";
import { useUiStore, type AppView } from "@/stores/ui-store";

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{
    label: string;
    icon: typeof LayoutGrid;
    view: AppView;
  }>;
}> = [
  {
    title: "工作",
    items: [
      { label: "工作台", icon: LayoutGrid, view: "workbench" },
      { label: "工具市场", icon: Puzzle, view: "tools" },
      { label: "任务历史", icon: History, view: "history" },
    ],
  },
  {
    title: "系统",
    items: [
      { label: "记忆系统", icon: Brain, view: "memory" },
      { label: "设置", icon: Settings, view: "settings" },
      { label: "帮助/文档", icon: HelpCircle, view: "help" },
    ],
  },
];

export function AppShell({ children }: { children: ReactNode }) {
  const view = useUiStore((s) => s.view);
  const setView = useUiStore((s) => s.setView);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);

  const modern = useUiStore((s) => s.modern);
  if (modern) return <WorkShell>{children}</WorkShell>;
  return (
    <div
      className={`app-shell${sidebarOpen ? "" : " sidebar-collapsed"}`}
      data-app-shell
    >
      {sidebarOpen ? (
        <Glass as="aside" className="sidebar" material="regular" aria-label="主导航">
          <div className="brand">
            <Sparkles className="brand-icon" aria-hidden />
            <span className="brand-text">Agent</span>
          </div>
          <nav className="nav-groups" aria-label="后台导航">
            {NAV_GROUPS.map((group) => (
              <div key={group.title} className="nav-group">
                <p className="nav-group-title">{group.title}</p>
                <ul className="nav-list" role="menubar">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = item.view === view;
                    return (
                      <li key={item.label}>
                        <button
                          type="button"
                          role="menuitem"
                          className={`nav-item${active ? " active" : ""}`}
                          data-nav={item.label}
                          aria-current={active ? "page" : undefined}
                          onClick={() => setView(item.view)}
                        >
                          <Icon aria-hidden />
                          <span>{item.label}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </Glass>
      ) : null}
      <div className="app-main">
        <button
          type="button"
          className="sidebar-toggle"
          data-sidebar-toggle
          aria-pressed={sidebarOpen}
          onClick={() => toggleSidebar()}
        >
          <PanelLeft aria-hidden width={16} height={16} />
          {sidebarOpen ? "隐藏侧栏" : "显示侧栏"}
        </button>
        {children}
      </div>
    </div>
  );
}
