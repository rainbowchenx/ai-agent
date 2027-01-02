import type { AppConfig } from "./config.js";

export type { DistillLastStatus, DistillStatusView } from "./memory-item.js";
export type {
  MemoryDeleteResult,
  MemoryErrorBody,
  MemoryItemView,
  MemorySearchHit,
  MemorySearchView,
  MemoryTreeNode,
  MemoryTreeNodeKind,
  MemoryTreeView,
} from "./memory-browser.js";

export type HealthResponse = {
  ok: true;
  version: string;
  instanceId?: string;
};

export type CreateSessionRequest = {
  title?: string;
};

export type CreateSessionResponse = {
  id: string;
};

export type SessionSummary = {
  id: string;
  title?: string;
  createdAt: string;
  updatedAt: string;
  workspaceRoot?: string;
  workspaceBound?: boolean;
  pinned?: boolean;
  archived?: boolean;
};

export type WorkspaceView = {
  requireTrust: boolean;
  defaultPath: string;
  trusted: Array<{ path: string; realPath: string; trustedAt: string }>;
};

export type BindSessionWorkspaceRequest = {
  path: string;
};

export type ListSessionsResponse = SessionSummary[];

export type MessageRole = "user" | "assistant" | "system" | "tool";

export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export type ImageAttachment = {
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  data: string;
};

export type MessageToolCall = {
  id: string;
  name: string;
  arguments?: unknown;
};

export type MessageUsage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  costTotal?: number;
};

export type MessageDto = {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  thinking?: string;
  images?: ImageAttachment[];
  toolCalls?: MessageToolCall[];
  usage?: MessageUsage;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  durationMs?: number;
};

export type ModelInputModality = "text" | "image";

export type ModelCapability = {
  ref: string;
  reasoning: boolean;
  input: ModelInputModality[];
  thinkingLevels: ThinkingLevel[];
  contextWindow: number;
};

export type ListModelsResponse = {
  models: ModelCapability[];
};

export type GetSessionResponse = {
  id: string;
  title?: string;
  workspaceRoot?: string;
  workspaceBound?: boolean;
  messages: MessageDto[];
  evidence?: import("./evidence.js").EvidenceRef[];
  report?: import("./evidence.js").DiffReportView;
  task?: import("./task-state.js").SessionTaskState;
  interrupt?: import("./task-state.js").SessionInterruptRecord;
  latestRun?: {
    runId: string;
    status: "running" | "completed" | "stopped" | "error";
  };
};

export type SessionPreviewResponse = {
  sourceId: string;
  path: string;
  startLine: number;
  endLine: number;
  excerpt: string;
  stale: boolean;
  version: string;
};

export type PatchSessionRequest = {
  title?: string;
  pinned?: boolean;
  archived?: boolean;
};

export type PatchSessionResponse = SessionSummary;

export type DeleteSessionResponse = {
  ok: true;
};

export type CompactSessionResponse = {
  compacted: boolean;
  message?: string;
};

export type PostMessageRequest = {
  content: string;
};

export type GetConfigResponse = AppConfig;

export type PutConfigRequest = AppConfig;

export type RunWsRequest = {
  type: "run";
  sessionId: string;
  content: string;
  images?: ImageAttachment[];
  thinkingLevel?: ThinkingLevel;
  requestId?: string;
};

export type SteerWsRequest = {
  type: "steer";
  sessionId: string;
  runId: string;
  content: string;
  images?: ImageAttachment[];
  requestId?: string;
};

export type FollowUpWsRequest = {
  type: "follow_up";
  sessionId: string;
  runId: string;
  content: string;
  images?: ImageAttachment[];
  requestId?: string;
};

export type QueueItem = {
  id: string;
  kind: "steer" | "follow_up";
  content: string;
  images?: ImageAttachment[];
};

export type QueueWithdrawWsRequest = {
  type: "queue_withdraw";
  sessionId: string;
  runId: string;
  itemId: string;
  requestId?: string;
};

export type ContinueWsRequest = {
  type: "continue";
  sessionId: string;
  thinkingLevel?: ThinkingLevel;
  requestId?: string;
};

export type PermissionWsResponse = {
  type: "permission_response";
  requestId: string;
  allow: boolean;
  scope?: "once" | "session";
};

export type UserAnswerWsResponse = {
  type: "user_answer";
  requestId: string;
  answer: string;
};

export type ListSessionFilesResponse = {
  files: Array<{ path: string; kind: "file" }>;
};

export type StopRunResponse = {
  ok: true;
};

export type ListSessionRunsResponse = {
  runs: Array<{
    runId: string;
    traceId: string;
    status: "running" | "completed" | "stopped" | "error";
    createdAt: string;
    endedAt?: string;
  }>;
};

export type GetRunTraceResponse = {
  runId: string;
  traceId: string;
  status: "running" | "completed" | "stopped" | "error";
  createdAt: string;
  endedAt?: string;
  spans: Array<{
    spanId: string;
    parentSpanId?: string;
    name: string;
    kind: "generation" | "tool" | "permission";
    status?: "ok" | "error";
    startedAt: string;
    endedAt?: string;
    summary?: string;
    usage?: MessageUsage;
  }>;
};

export type WsClientMessage =
  | RunWsRequest
  | SteerWsRequest
  | FollowUpWsRequest
  | ContinueWsRequest
  | QueueWithdrawWsRequest
  | PermissionWsResponse
  | UserAnswerWsResponse;

export type McpServerStatus =
  | "connecting"
  | "ready"
  | "error"
  | "closed"
  | "disabled";

export type McpToolStatusView = {
  name: string;
  description?: string;
};

export type McpServerStatusView = {
  name: string;
  enabled: boolean;
  transport: "stdio" | "http";
  status: McpServerStatus;
  toolCount: number;
  tools: McpToolStatusView[];
  lastError?: string;
};

export type ListMcpStatusResponse = McpServerStatusView[];

export type RefreshMcpResponse = {
  ok: true;
  status: McpServerStatusView;
};

export type OpenVikingStatus =
  | "stopped"
  | "starting"
  | "ready"
  | "needs_config"
  | "error";

export type OpenVikingStatusView = {
  status: OpenVikingStatus;
  enabled: boolean;
  ownedProcess: boolean;
  mcpUrl: string;
  lastError?: string;
};

export type PackageResourceType = "skill" | "prompt" | "extension" | "theme";

export type CatalogPackage = {
  name: string;
  version: string;
  description: string;
  author: string;
  downloadsMonthly: number;
  updatedAt: string;
  types: PackageResourceType[];
  installable: boolean;
  installBlockReason?: string;
  npmUrl?: string;
  homepage?: string;
  installed?: { version: string; enabled: boolean };
};

export type ListCatalogResponse = {
  items: CatalogPackage[];
  total: number;
  page: number;
  pageSize: number;
  fetchedAt: string;
  stale?: boolean;
  syncing?: boolean;
};

export type InstalledSkill = {
  name: string;
  description: string;
  packageName: string;
  disableModelInvocation: boolean;
};

export type InstalledPrompt = {
  name: string;
  description: string;
  argumentHint?: string;
  packageName: string;
};

export type InstalledTool = {
  name: string;
  description: string;
  packageName: string;
};

export type InstalledCommand = {
  name: string;
  description: string;
  packageName: string;
};

export type InstalledPackage = {
  name: string;
  version: string;
  enabled: boolean;
  installedAt: string;
  skills: InstalledSkill[];
  prompts: InstalledPrompt[];
  tools: InstalledTool[];
  commands: InstalledCommand[];
  warnings: string[];
  missing?: boolean;
};

export type ListInstalledPackagesResponse = {
  packages: InstalledPackage[];
};

export type InstallPackageRequest = {
  name: string;
};

export type ListSkillsResponse = {
  skills: InstalledSkill[];
};

export type ListPromptsResponse = {
  prompts: InstalledPrompt[];
};

export type ListCommandsResponse = {
  commands: InstalledCommand[];
};

export type RunPackageCommandRequest = {
  name: string;
  args?: string;
  sessionId?: string;
};

export type RunPackageCommandResponse = {
  text: string;
  notices: string[];
};

export type PackageConfirm = {
  requestId: string;
  sessionId: string;
  title: string;
  message: string;
};

export type ListPackageConfirmsResponse = {
  confirms: PackageConfirm[];
};

export type AnswerPackageConfirmRequest = {
  requestId: string;
  allow: boolean;
};
