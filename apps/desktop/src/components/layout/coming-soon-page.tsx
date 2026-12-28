import { useUiStore } from "@/stores/ui-store";

export function ComingSoonPage({ title }: { title: string }) {
  const setView = useUiStore((s) => s.setView);

  return (
    <div className="coming-soon-page" data-coming-soon>
      <div className="coming-soon-card">
        <h1>{title}</h1>
        <p>即将开放</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setView("workbench")}
        >
          回到工作台
        </button>
      </div>
    </div>
  );
}
