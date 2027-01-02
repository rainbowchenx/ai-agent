import type {
  AppConfig,
  CreateSessionResponse,
  CredentialInfo,
  DistillStatusView,
  GetRunTraceResponse,
  CompactSessionResponse,
  DeleteSessionResponse,
  GetSessionResponse,
  HealthResponse,
  SetupProbeResponse,
  SetupSampleWorkspaceResponse,
  SetupStatusResponse,
  PrivacyDestinationsResponse,
  PatchSessionRequest,
  PatchSessionResponse,
  ListCredentialsResponse,
  ListMcpStatusResponse,
  ListSessionFilesResponse,
  ListModelsResponse,
  ListCatalogResponse,
  CatalogPackage,
  ListInstalledPackagesResponse,
  InstalledPackage,
  ListSkillsResponse,
  ListPromptsResponse,
  ListCommandsResponse,
  RunPackageCommandRequest,
  RunPackageCommandResponse,
  ListPackageConfirmsResponse,
  ListSessionRunsResponse,
  ListSessionsResponse,
  WorkspaceView,
  SessionPreviewResponse,
  MemoryDeleteResult,
  MemoryItemView,
  MemorySearchView,
  MemoryTreeView,
  OpenVikingStatusView,
  RefreshMcpResponse,
  StopRunResponse,
  SystemPathsResponse,
} from "@agent2026/shared";

let apiToken = "";

export function setApiAuthToken(token: string): void {
  apiToken = token;
}

async function apiFetch(
  input: string,
  init?: RequestInit,
): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (apiToken) {
    headers.set("Authorization", `Bearer ${apiToken}`);
  }
  return fetch(input, { ...init, headers });
}

export async function getServerBaseUrl(): Promise<string> {
  return window.agentDesktop.getServerBaseUrl();
}

export async function getServerAuth(): Promise<{
  baseUrl: string;
  token: string;
  instanceId: string;
}> {
  return window.agentDesktop.getServerAuth();
}

export async function fetchHealth(baseUrl: string): Promise<HealthResponse> {
  const res = await apiFetch(`${baseUrl}/health`);
  if (!res.ok) {
    throw new Error(`health ${res.status}`);
  }
  return (await res.json()) as HealthResponse;
}

export async function fetchSystem(
  baseUrl: string,
): Promise<SystemPathsResponse> {
  const res = await apiFetch(`${baseUrl}/system`);
  if (!res.ok) {
    throw new Error(`system ${res.status}`);
  }
  return (await res.json()) as SystemPathsResponse;
}

export async function fetchModels(baseUrl: string): Promise<ListModelsResponse> {
  const res = await apiFetch(`${baseUrl}/models`);
  if (!res.ok) {
    throw new Error(`get models ${res.status}`);
  }
  return (await res.json()) as ListModelsResponse;
}

export async function fetchPackageCatalog(
  baseUrl: string,
  query: { q?: string; type?: string; page?: number; installable?: boolean } = {},
): Promise<ListCatalogResponse> {
  const params = new URLSearchParams();
  if (query.q) {
    params.set("q", query.q);
  }
  if (query.type) {
    params.set("type", query.type);
  }
  if (query.installable) {
    params.set("installable", "1");
  }
  if (query.page) {
    params.set("page", String(query.page));
  }
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const res = await apiFetch(`${baseUrl}/packages/catalog${suffix}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `get catalog ${res.status}`);
  }
  return (await res.json()) as ListCatalogResponse;
}

export async function fetchPackageDetail(
  baseUrl: string,
  name: string,
): Promise<CatalogPackage> {
  const res = await apiFetch(
    `${baseUrl}/packages/detail?name=${encodeURIComponent(name)}`,
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `get package detail ${res.status}`);
  }
  return (await res.json()) as CatalogPackage;
}

export async function fetchInstalledPackages(
  baseUrl: string,
): Promise<ListInstalledPackagesResponse> {
  const res = await apiFetch(`${baseUrl}/packages/installed`);
  if (!res.ok) {
    throw new Error(`get installed packages ${res.status}`);
  }
  return (await res.json()) as ListInstalledPackagesResponse;
}

async function postPackageAction(
  baseUrl: string,
  path: string,
  name: string,
): Promise<InstalledPackage | { ok: true }> {
  const res = await apiFetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `${path} ${res.status}`);
  }
  return (await res.json()) as InstalledPackage | { ok: true };
}

export function installPackage(baseUrl: string, name: string) {
  return postPackageAction(baseUrl, "/packages/install", name);
}

export function updatePackage(baseUrl: string, name: string) {
  return postPackageAction(baseUrl, "/packages/update", name);
}

export function enablePackage(baseUrl: string, name: string) {
  return postPackageAction(baseUrl, "/packages/enable", name);
}

export function disablePackage(baseUrl: string, name: string) {
  return postPackageAction(baseUrl, "/packages/disable", name);
}

export function uninstallPackage(baseUrl: string, name: string) {
  return postPackageAction(baseUrl, "/packages/uninstall", name);
}

export async function fetchSkills(baseUrl: string): Promise<ListSkillsResponse> {
  const res = await apiFetch(`${baseUrl}/skills`);
  if (!res.ok) {
    throw new Error(`get skills ${res.status}`);
  }
  return (await res.json()) as ListSkillsResponse;
}

export async function fetchPrompts(
  baseUrl: string,
): Promise<ListPromptsResponse> {
  const res = await apiFetch(`${baseUrl}/prompts`);
  if (!res.ok) {
    throw new Error(`get prompts ${res.status}`);
  }
  return (await res.json()) as ListPromptsResponse;
}

export async function fetchCommands(
  baseUrl: string,
): Promise<ListCommandsResponse> {
  const res = await apiFetch(`${baseUrl}/commands`);
  if (!res.ok) {
    throw new Error(`get commands ${res.status}`);
  }
  return (await res.json()) as ListCommandsResponse;
}

export async function runPackageCommand(
  baseUrl: string,
  body: RunPackageCommandRequest,
): Promise<RunPackageCommandResponse> {
  const res = await apiFetch(`${baseUrl}/packages/commands`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error ?? `run command ${res.status}`);
  }
  return (await res.json()) as RunPackageCommandResponse;
}

export async function fetchPackageConfirms(
  baseUrl: string,
  sessionId: string,
): Promise<ListPackageConfirmsResponse> {
  const res = await apiFetch(
    `${baseUrl}/packages/confirms?sessionId=${encodeURIComponent(sessionId)}`,
  );
  if (!res.ok) {
    throw new Error(`get package confirms ${res.status}`);
  }
  return (await res.json()) as ListPackageConfirmsResponse;
}

export async function answerPackageConfirm(
  baseUrl: string,
  requestId: string,
  allow: boolean,
): Promise<void> {
  const res = await apiFetch(`${baseUrl}/packages/confirms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requestId, allow }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `answer package confirm ${res.status}`);
  }
}

export async function fetchConfig(baseUrl: string): Promise<AppConfig> {
  const res = await apiFetch(`${baseUrl}/config`);
  if (!res.ok) {
    throw new Error(`get config ${res.status}`);
  }
  return (await res.json()) as AppConfig;
}

export async function putConfig(
  baseUrl: string,
  config: AppConfig,
): Promise<AppConfig> {
  const res = await apiFetch(`${baseUrl}/config`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`put config ${res.status}${text ? ` — ${text}` : ""}`);
  }
  return (await res.json()) as AppConfig;
}

export async function fetchCredentials(
  baseUrl: string,
): Promise<ListCredentialsResponse> {
  const res = await apiFetch(`${baseUrl}/credentials`);
  if (!res.ok) {
    throw new Error(`get credentials ${res.status}`);
  }
  return (await res.json()) as ListCredentialsResponse;
}

export async function putCredential(
  baseUrl: string,
  ref: string,
  value: string,
): Promise<CredentialInfo> {
  const res = await apiFetch(
    `${baseUrl}/credentials/${encodeURIComponent(ref)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value }),
    },
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`put credential ${res.status}${text ? ` — ${text}` : ""}`);
  }
  return (await res.json()) as CredentialInfo;
}

export async function listSessions(
  baseUrl: string,
): Promise<ListSessionsResponse> {
  const res = await apiFetch(`${baseUrl}/sessions`);
  if (!res.ok) {
    throw new Error(`list sessions ${res.status}`);
  }
  return (await res.json()) as ListSessionsResponse;
}

export async function createSession(
  baseUrl: string,
  title?: string,
): Promise<CreateSessionResponse> {
  const res = await apiFetch(`${baseUrl}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(title ? { title } : {}),
  });
  if (!res.ok) {
    throw new Error(`create session ${res.status}`);
  }
  return (await res.json()) as CreateSessionResponse;
}

export async function listSessionFiles(
  baseUrl: string,
  id: string,
  query = "",
): Promise<ListSessionFilesResponse> {
  const params = new URLSearchParams();
  if (query) {
    params.set("q", query);
  }
  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  const res = await apiFetch(
    `${baseUrl}/sessions/${encodeURIComponent(id)}/files${suffix}`,
  );
  if (!res.ok) {
    throw new Error(`list session files ${res.status}`);
  }
  return (await res.json()) as ListSessionFilesResponse;
}

export async function getSession(
  baseUrl: string,
  id: string,
): Promise<GetSessionResponse> {
  const res = await apiFetch(`${baseUrl}/sessions/${id}`);
  if (!res.ok) {
    throw new Error(`get session ${res.status}`);
  }
  return (await res.json()) as GetSessionResponse;
}

export async function patchSession(
  baseUrl: string,
  id: string,
  patch: PatchSessionRequest,
): Promise<PatchSessionResponse> {
  const res = await apiFetch(`${baseUrl}/sessions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    throw new Error(`patch session ${res.status}`);
  }
  return (await res.json()) as PatchSessionResponse;
}

export async function deleteSession(
  baseUrl: string,
  id: string,
): Promise<DeleteSessionResponse> {
  const res = await apiFetch(`${baseUrl}/sessions/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (res.status === 409) {
    throw new Error("请先停止当前运行");
  }
  if (!res.ok) {
    throw new Error(`delete session ${res.status}`);
  }
  return (await res.json()) as DeleteSessionResponse;
}

export async function compactSession(
  baseUrl: string,
  id: string,
): Promise<CompactSessionResponse> {
  const res = await apiFetch(
    `${baseUrl}/sessions/${encodeURIComponent(id)}/compact`,
    { method: "POST" },
  );
  if (res.status === 409) {
    throw new Error("当前会话已有进行中的运行");
  }
  if (!res.ok) {
    throw new Error(`compact session ${res.status}`);
  }
  return (await res.json()) as CompactSessionResponse;
}

export async function stopRun(
  baseUrl: string,
  runId: string,
): Promise<StopRunResponse> {
  const res = await apiFetch(`${baseUrl}/runs/${runId}/stop`, { method: "POST" });
  if (!res.ok) {
    throw new Error(`stop run ${res.status}`);
  }
  return (await res.json()) as StopRunResponse;
}

export async function listSessionRuns(
  baseUrl: string,
  sessionId: string,
  limit = 20,
): Promise<ListSessionRunsResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  const res = await apiFetch(
    `${baseUrl}/sessions/${encodeURIComponent(sessionId)}/runs?${params}`,
  );
  if (!res.ok) {
    throw new Error(`list session runs ${res.status}`);
  }
  return (await res.json()) as ListSessionRunsResponse;
}

export async function getRunTrace(
  baseUrl: string,
  runId: string,
): Promise<GetRunTraceResponse> {
  const res = await apiFetch(`${baseUrl}/runs/${encodeURIComponent(runId)}/trace`);
  if (!res.ok) {
    throw new Error(`get run trace ${res.status}`);
  }
  return (await res.json()) as GetRunTraceResponse;
}

export async function fetchMcpStatus(
  baseUrl: string,
): Promise<ListMcpStatusResponse> {
  const res = await apiFetch(`${baseUrl}/mcp/status`);
  if (!res.ok) {
    throw new Error(`mcp status ${res.status}`);
  }
  return (await res.json()) as ListMcpStatusResponse;
}

export async function refreshMcpServer(
  baseUrl: string,
  serverName: string,
): Promise<RefreshMcpResponse> {
  const res = await apiFetch(
    `${baseUrl}/mcp/${encodeURIComponent(serverName)}/refresh`,
    { method: "POST" },
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`mcp refresh ${res.status}${text ? ` — ${text}` : ""}`);
  }
  return (await res.json()) as RefreshMcpResponse;
}

export async function fetchOpenVikingStatus(
  baseUrl: string,
): Promise<OpenVikingStatusView> {
  const res = await apiFetch(`${baseUrl}/openviking/status`);
  if (!res.ok) {
    throw new Error(`openviking status ${res.status}`);
  }
  return (await res.json()) as OpenVikingStatusView;
}

export async function retryOpenViking(
  baseUrl: string,
): Promise<OpenVikingStatusView> {
  const res = await apiFetch(`${baseUrl}/openviking/retry`, { method: "POST" });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `openviking retry ${res.status}${text ? ` — ${text}` : ""}`,
    );
  }
  return (await res.json()) as OpenVikingStatusView;
}

export async function fetchDistillStatus(
  baseUrl: string,
): Promise<DistillStatusView> {
  const res = await apiFetch(`${baseUrl}/memory/distill/status`);
  if (!res.ok) {
    throw new Error(`distill status ${res.status}`);
  }
  return (await res.json()) as DistillStatusView;
}

export async function fetchMemoryTree(
  baseUrl: string,
  uri?: string,
): Promise<MemoryTreeView> {
  const q = uri ? `?uri=${encodeURIComponent(uri)}` : "";
  const res = await apiFetch(`${baseUrl}/memory/tree${q}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error(`memory tree ${res.status}`), {
      status: res.status,
      reason: (body as { reason?: string }).reason,
    });
  }
  return (await res.json()) as MemoryTreeView;
}

export async function fetchMemoryItem(
  baseUrl: string,
  uri: string,
): Promise<MemoryItemView> {
  const res = await apiFetch(
    `${baseUrl}/memory/item?uri=${encodeURIComponent(uri)}`,
  );
  if (!res.ok) {
    throw new Error(`memory item ${res.status}`);
  }
  return (await res.json()) as MemoryItemView;
}

export async function searchMemory(
  baseUrl: string,
  query: string,
  limit?: number,
): Promise<MemorySearchView> {
  const res = await apiFetch(`${baseUrl}/memory/search`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, limit }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error(`memory search ${res.status}`), {
      status: res.status,
      reason: (body as { reason?: string }).reason,
    });
  }
  return (await res.json()) as MemorySearchView;
}

export async function deleteMemoryItem(
  baseUrl: string,
  uri: string,
): Promise<MemoryDeleteResult> {
  const res = await apiFetch(`${baseUrl}/memory/item`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uri }),
  });
  if (!res.ok) {
    throw new Error(`memory delete ${res.status}`);
  }
  return (await res.json()) as MemoryDeleteResult;
}

export async function fetchWorkspace(baseUrl: string): Promise<WorkspaceView> {
  const res = await apiFetch(`${baseUrl}/workspace`);
  if (!res.ok) {
    throw new Error(`workspace ${res.status}`);
  }
  return (await res.json()) as WorkspaceView;
}

export async function trustWorkspace(
  baseUrl: string,
  path: string,
): Promise<void> {
  const res = await apiFetch(`${baseUrl}/workspace/trust`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (!res.ok) {
    throw new Error(`trust workspace ${res.status}`);
  }
}

export async function unbindWorkspace(baseUrl: string): Promise<void> {
  const res = await apiFetch(`${baseUrl}/workspace/unbind`, { method: "POST" });
  if (!res.ok) {
    throw new Error(`unbind workspace ${res.status}`);
  }
}

export async function fetchSessionPreview(
  baseUrl: string,
  sessionId: string,
  sourceId: string,
): Promise<SessionPreviewResponse> {
  const res = await apiFetch(
    `${baseUrl}/sessions/${encodeURIComponent(sessionId)}/preview?sourceId=${encodeURIComponent(sourceId)}`,
  );
  if (!res.ok) {
    throw new Error(`preview ${res.status}`);
  }
  return (await res.json()) as SessionPreviewResponse;
}

export async function fetchPrivacy(
  baseUrl: string,
): Promise<PrivacyDestinationsResponse> {
  const res = await apiFetch(`${baseUrl}/privacy`);
  if (!res.ok) {
    throw new Error(`privacy ${res.status}`);
  }
  return (await res.json()) as PrivacyDestinationsResponse;
}

export async function fetchSetupStatus(
  baseUrl: string,
): Promise<SetupStatusResponse> {
  const res = await apiFetch(`${baseUrl}/setup/status`);
  if (!res.ok) {
    throw new Error(`setup status ${res.status}`);
  }
  return (await res.json()) as SetupStatusResponse;
}

export async function probeSetup(
  baseUrl: string,
): Promise<SetupProbeResponse> {
  const res = await apiFetch(`${baseUrl}/setup/probe`, { method: "POST" });
  const body = (await res.json()) as SetupProbeResponse;
  if (!res.ok) {
    throw new Error(body.message || `setup probe ${res.status}`);
  }
  return body;
}

export async function createSampleWorkspace(
  baseUrl: string,
): Promise<SetupSampleWorkspaceResponse> {
  const res = await apiFetch(`${baseUrl}/setup/sample-workspace`, {
    method: "POST",
  });
  if (!res.ok) {
    throw new Error(`sample workspace ${res.status}`);
  }
  return (await res.json()) as SetupSampleWorkspaceResponse;
}

export async function bindSessionWorkspace(
  baseUrl: string,
  sessionId: string,
  path: string,
): Promise<void> {
  const res = await apiFetch(
    `${baseUrl}/sessions/${encodeURIComponent(sessionId)}/workspace`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    },
  );
  if (!res.ok) {
    throw new Error(`bind workspace ${res.status}`);
  }
}
