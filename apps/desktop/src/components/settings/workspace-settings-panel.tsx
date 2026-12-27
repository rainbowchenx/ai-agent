import { useEffect, useState } from "react";
import type { WorkspaceView } from "@agent2026/shared";
import {
  fetchWorkspace,
  trustWorkspace,
  unbindWorkspace,
} from "@/lib/api";

export function WorkspaceSettingsPanel({ baseUrl }: { baseUrl: string }) {
  const [view, setView] = useState<WorkspaceView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const reload = async () => {
    const next = await fetchWorkspace(baseUrl);
    setView(next);
  };

  useEffect(() => {
    void reload().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : String(err));
    });
  }, [baseUrl]);

  const trustedPath = view?.trusted[0]?.path ?? "";

  return (
    <div data-settings-workspace-panel>
      <p className="helper-text">
        选择并确认本地目录后，会话才能读取其中的文件。
      </p>
      <p className="font-mono text-xs" data-workspace-path>
        {trustedPath || "尚未确认工作区"}
      </p>
      {error ? <p className="helper-text">{error}</p> : null}
      {hint ? <p className="helper-text">{hint}</p> : null}
      <div className="action-row">
        <button
          type="button"
          className="btn btn-primary"
          data-workspace-pick
          onClick={() => {
            void (async () => {
              try {
                const picked = await window.agentDesktop.pickWorkspaceDirectory();
                if (!picked) {
                  return;
                }
                await trustWorkspace(baseUrl, picked);
                await reload();
                setHint("已确认工作区");
                setError(null);
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            })();
          }}
        >
          选择并信任目录
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          data-workspace-unbind
          onClick={() => {
            void (async () => {
              try {
                await unbindWorkspace(baseUrl);
                await reload();
                setHint("已解除工作区信任");
                setError(null);
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            })();
          }}
        >
          解除绑定
        </button>
      </div>
    </div>
  );
}
