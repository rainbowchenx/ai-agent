import { useUiStore } from "@/stores/ui-store";
import { useEffect, useState } from "react";
import type { SetupStatusResponse } from "@agent2026/shared";
import {
  bindSessionWorkspace,
  createSampleWorkspace,
  fetchSetupStatus,
  probeSetup,
  putCredential,
} from "@/lib/api";
import { useSessionStore } from "@/stores/session-store";

export function FirstUsePanel() {
  const baseUrl = useSessionStore((s) => s.baseUrl);
  const selectedSessionId = useSessionStore((s) => s.selectedSessionId);
  const sessions = useSessionStore((s) => s.sessions);
  const createAndSelect = useSessionStore((s) => s.createAndSelect);
  const sendMessage = useSessionStore((s) => s.sendMessage);
  const loadConfig = useSessionStore((s) => s.loadConfig);
  const refreshSessions = useSessionStore((s) => s.refreshSessions);
  const [status, setStatus] = useState<SetupStatusResponse | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const openSettings = () => {
    const ui = useUiStore.getState();
    ui.setSettingsSection(status?.modelReady ? "section-workspace" : "section-models");
    ui.setView("settings");
  };

  const reload = async () => {
    if (!baseUrl) {
      return null;
    }
    const next = await fetchSetupStatus(baseUrl);
    setStatus(next);
    return next;
  };

  useEffect(() => {
    if (!baseUrl) {
      return;
    }
    let cancelled = false;
    const tick = async () => {
      try {
        const next = await fetchSetupStatus(baseUrl);
        if (!cancelled) {
          setStatus(next);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    };
    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [baseUrl]);

  const prepareSample = async () => {
    const created = await createSampleWorkspace(baseUrl);
    await loadConfig();
    const selected = sessions.find((item) => item.id === selectedSessionId);
    if (selectedSessionId && selected?.workspaceBound === false) {
      await bindSessionWorkspace(baseUrl, selectedSessionId, created.path);
      await refreshSessions();
    }
    await reload();
    return created;
  };

  if (!status || (status.modelReady && status.workspaceReady)) {
    return null;
  }

  return (
    <section className="border-b px-7 py-3 text-sm" data-first-use>
      <h2 className="font-medium">{!status.modelReady ? "连接模型" : "准备工作区"}</h2>
      <p className="mt-1 text-muted-foreground">
        {!status.modelReady ? "保存密钥并测试连接，或在设置里选择其他模型。" :
          "在设置中选择可信目录，或用内置样例体验文档比对。"}
      </p>
      <button type="button" className="mt-2 underline" onClick={openSettings}>
        {status.modelReady ? "管理可信目录" : "选择其他模型"}
      </button>
      <ul className="mt-2 list-disc space-y-1 pl-5" data-first-use-destinations>
        {status.destinations.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      {!status.modelReady ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            className="min-w-[16rem] rounded-md border px-2 py-1"
            data-first-use-key
            type="password"
            value={apiKey}
            placeholder="粘贴模型 API Key"
            onChange={(event) => setApiKey(event.target.value)}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            data-first-use-save-key
            disabled={busy || !apiKey.trim()}
            onClick={() => {
              void (async () => {
                setBusy(true);
                try {
                  await putCredential(baseUrl, status.providerId, apiKey.trim());
                  setApiKey("");
                  await reload();
                  setHint("已保存模型密钥");
                  setError(null);
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            保存密钥
          </button>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-first-use-probe
          disabled={busy}
          onClick={() => {
            void (async () => {
              setBusy(true);
              try {
                const result = await probeSetup(baseUrl);
                setHint(result.message);
                setError(null);
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          测试连通
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-first-use-sample
          disabled={busy}
          onClick={() => {
            void (async () => {
              setBusy(true);
              try {
                const created = await prepareSample();
                setHint(`已准备示例工作区：${created.path}`);
                setError(null);
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          准备示例工作区
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          data-first-use-start
          disabled={busy || !status.modelReady}
          onClick={() => {
            void (async () => {
              setBusy(true);
              try {
                if (!status.workspaceReady) {
                  await prepareSample();
                }
                const created = await createAndSelect("示例比对");
                if (created) {
                  sendMessage("比较 old.md 和 new.md 的权限差异");
                }
                setError(null);
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          开始示例比对
        </button>
      </div>
      {hint ? <p className="mt-2 helper-text">{hint}</p> : null}
      {error ? <p className="mt-2 helper-text">{error}</p> : null}
    </section>
  );
}
