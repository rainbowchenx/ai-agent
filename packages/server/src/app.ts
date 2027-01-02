import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import type { MutableModels } from "@earendil-works/pi-ai";
import type { AppConfig } from "@agent2026/shared";
import { defaultSqlitePath, openSqlite } from "./db/sqlite.js";
import { resolveWorkspaceRoot } from "./workspace-root.js";
import { createConfigService } from "./config/config-service.js";
import {
  defaultConfigPath,
  defaultCredentialsPath,
} from "./config/load-config.js";
import { createCredentialStore } from "./credentials/store.js";
import { createMcpSupervisor, type McpSupervisor } from "./mcp/supervisor.js";
import {
  createGeneralMcpSupervisor,
  type GeneralMcpSupervisor,
} from "./pi/general-mcp-supervisor.js";
import { createMemoryBrowser } from "./memory/browse-openviking.js";
import {
  createMemoryConsolidator,
  type MemoryConsolidator,
} from "./memory/consolidator.js";
import {
  createMemoryRecaller,
  type MemoryRecaller,
} from "./memory/recaller.js";
import {
  createDefaultEnsureRuntime,
  createDefaultOpenVikingHealthCheck,
  createDefaultSpawnServer,
  createOpenVikingSupervisor,
  type OpenVikingDeps,
  type OpenVikingSupervisor,
} from "./openviking/supervisor.js";
import { OPENVIKING_SERVER_NAME } from "./openviking/constants.js";
import { defaultOpenVikingPaths } from "./openviking/paths.js";
import { AskUserBroker } from "./permissions/ask-user-broker.js";
import { PermissionBroker } from "./permissions/permission-broker.js";
import { completeText } from "./pi/complete-text.js";
import { createAppModels } from "./pi/create-models.js";
import {
  envNamesForProviderAuth,
  firstEnvValue,
} from "./pi/provider-env.js";
import { createFileCredentialStore } from "./pi/file-credential-store.js";
import {
  importLegacyProviders,
  providerCatalogChanged,
  remapConfigProviderIds,
} from "./pi/import-legacy-providers.js";
import { JsonlPiSessionStore } from "./pi/jsonl-session-store.js";
import { migrateSqliteSessions } from "./pi/migrate-sqlite-sessions.js";
import {
  readModelsFile,
  writeModelsFile,
  type ModelsFile,
} from "./pi/models-file.js";
import {
  defaultLegacyImportMarkerPath,
  defaultMigrationMarkerPath,
  defaultPackagesRoot,
  defaultPiAuthPath,
  defaultPiModelsPath,
  defaultPiSessionsDir,
} from "./pi/paths.js";
import { createNpmRegistry, type PackageRegistry } from "./packages/registry.js";
import { PackageConfirmBroker } from "./packages/confirm-broker.js";
import { PackageStore } from "./packages/store.js";
import { registerPackageRoutes } from "./routes/packages.js";
import {
  enforceInstanceAuth,
  isAllowedCorsOrigin,
} from "./auth/instance-auth.js";
import { registerConfigRoutes } from "./routes/config.js";
import { registerModelsRoutes } from "./routes/models.js";
import { registerCredentialRoutes } from "./routes/credentials.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerMcpRoutes } from "./routes/mcp.js";
import { registerMemoryRoutes } from "./routes/memory.js";
import { registerOpenVikingRoutes } from "./routes/openviking.js";
import { flushSidecarWrites, registerRunRoutes } from "./routes/runs.js";
import { registerSessionsRoutes } from "./routes/sessions.js";
import { registerSetupRoutes } from "./routes/setup.js";
import { registerPrivacyRoutes } from "./routes/privacy.js";
import { RequestLedger } from "./ws/request-ledger.js";
import { registerWorkspaceRoutes } from "./routes/workspace.js";
import { WorkspaceTrustStore } from "./workspace/workspace-trust.js";
import { registerSystemRoutes } from "./routes/system.js";
import { registerTraceRoutes } from "./routes/traces.js";
import { SqliteSessionStore } from "./store/sqlite-session-store.js";
import { SqliteTracePort } from "./store/sqlite-trace-port.js";
import { RunHub } from "./ws/run-hub.js";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

function conversationEnvNamesForProvider(
  providerId: string,
  config: AppConfig,
): string[] {
  const entry = config.providers.entries[providerId];
  return envNamesForProviderAuth({
    providerId,
    type: entry?.type,
    baseUrl: entry?.baseUrl,
    apiKeyEnv: entry?.apiKeyEnv,
  });
}

function hydrateModelsFileApiKeyEnv(
  modelsFile: ModelsFile,
  config: AppConfig,
): ModelsFile {
  const remapped = remapConfigProviderIds(config);
  const providers: ModelsFile["providers"] = {};
  for (const [id, entry] of Object.entries(modelsFile.providers)) {
    const fromConfig = remapped.providers.entries[id]?.apiKeyEnv;
    const apiKeyEnv =
      typeof entry.apiKeyEnv === "string" && entry.apiKeyEnv.length > 0
        ? entry.apiKeyEnv
        : fromConfig;
    providers[id] = {
      ...entry,
      models: [...entry.models],
      ...(typeof apiKeyEnv === "string" && apiKeyEnv.length > 0
        ? { apiKeyEnv }
        : {}),
    };
  }
  return { providers };
}

export type CreateAppOptions = {
  configPath?: string;
  credentialsPath?: string;
  dbPath?: string;
  /** Injected Pi models for tests so CI does not need a real API key. */
  piModels?: MutableModels;
  piSessionsDir?: string;
  piAuthPath?: string;
  piModelsPath?: string;
  packagesRoot?: string;
  packageRegistry?: PackageRegistry;
  workspaceRoot?: string;
  /** Injected OpenViking MCP supervisor (tests); default creates a real one. */
  mcp?: McpSupervisor;
  /** Injected user MCP supervisor (tests); default creates a real Pi MCP one. */
  generalMcp?: GeneralMcpSupervisor;
  /** Skip initial MCP reconcile (tests that do not need MCP). */
  skipMcpReconcile?: boolean;
  /** Injected OpenViking supervisor (tests); default creates a real one. */
  openViking?: OpenVikingSupervisor;
  /**
   * Partial OV deps overrides (tests). Ignored when `openViking` is injected.
   * Enables hanging ensureRuntime/health without replacing the whole supervisor.
   */
  openVikingDeps?: Partial<
    Omit<OpenVikingDeps, "writeConfigPreset" | "paths">
  > & { paths?: OpenVikingDeps["paths"] };
  /** Skip initial OpenViking reconcile (tests that do not need OV). */
  skipOpenVikingReconcile?: boolean;
  /** Injected memory consolidator (tests); default creates a real one. */
  memory?: MemoryConsolidator;
  /** Injected memory recaller (tests); default creates a real one. */
  memoryRecaller?: MemoryRecaller;
  instanceToken?: string;
  instanceId?: string;
  requireWorkspaceTrust?: boolean;
};

export async function createApp(
  options: CreateAppOptions = {},
): Promise<FastifyInstance> {
  const configPath = options.configPath ?? defaultConfigPath();
  const credentialsPath =
    options.credentialsPath ?? defaultCredentialsPath();
  const dbPath = options.dbPath ?? defaultSqlitePath();
  const workspaceRoot = resolveWorkspaceRoot({
    explicit: options.workspaceRoot,
  });
  const requireWorkspaceTrust =
    options.requireWorkspaceTrust ??
    process.env.AGENT2026_REQUIRE_WORKSPACE_TRUST === "1";
  const trustStore = new WorkspaceTrustStore(
    join(dirname(configPath), "workspaces.json"),
  );
  const packagesRoot =
    options.packagesRoot ??
    (options.configPath
      ? join(dirname(options.configPath), "packages")
      : defaultPackagesRoot());
  const packageStore = new PackageStore(
    packagesRoot,
    options.packageRegistry ?? createNpmRegistry(),
  );
  await packageStore.load();
  const packageConfirms = new PackageConfirmBroker();
  const piSessionsDir = options.piSessionsDir ?? defaultPiSessionsDir();
  const piAuthPath = options.piAuthPath ?? defaultPiAuthPath();
  const piModelsPath = options.piModelsPath ?? defaultPiModelsPath();
  const migrationMarkerPath = options.piSessionsDir
    ? join(piSessionsDir, ".migrated-from-sqlite.json")
    : defaultMigrationMarkerPath();
  const importMarkerPath = options.piAuthPath
    ? join(dirname(piAuthPath), ".imported-legacy.json")
    : defaultLegacyImportMarkerPath();

  const configService = createConfigService(configPath);
  const credentials = createCredentialStore(credentialsPath);

  // Startup: sqlite → jsonl → migrate → import legacy providers → createModels
  const db = openSqlite(dbPath);
  const sqliteSessionStore = new SqliteSessionStore(db);
  const sessionStore = new JsonlPiSessionStore(piSessionsDir);
  const tracePort = new SqliteTracePort(db);

  let sessionMigrationFailed = false;
  try {
    await migrateSqliteSessions({
      sqlite: sqliteSessionStore,
      jsonl: sessionStore,
      markerPath: migrationMarkerPath,
    });
  } catch (error) {
    sessionMigrationFailed = true;
    console.warn(
      "[sessions] migration failed:",
      error instanceof Error ? error.message : error,
    );
  }

  await importLegacyProviders({
    config: configService.get(),
    credentials,
    authPath: piAuthPath,
    modelsPath: piModelsPath,
    markerPath: importMarkerPath,
  });

  const piCredentials = createFileCredentialStore(piAuthPath);

  const importedConfig = remapConfigProviderIds(configService.get());
  if (
    JSON.stringify(importedConfig.providers) !==
      JSON.stringify(configService.get().providers) ||
    importedConfig.agents.default.model !==
      configService.get().agents.default.model
  ) {
    configService.set(importedConfig);
  }

  const rawModelsFile = await readModelsFile(piModelsPath);
  const modelsFile = hydrateModelsFileApiKeyEnv(rawModelsFile, importedConfig);
  if (JSON.stringify(modelsFile) !== JSON.stringify(rawModelsFile)) {
    await writeModelsFile(piModelsPath, modelsFile);
  }
  const piModels =
    options.piModels ??
    createAppModels({
      credentials: piCredentials,
      modelsFile,
    });
  let liveModels = piModels;
  const runtimeModels = new Proxy(piModels, {
    get(_target, prop) {
      const current = liveModels as unknown as Record<PropertyKey, unknown>;
      const value = Reflect.get(current, prop, liveModels);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(liveModels)
        : value;
    },
  });

  function modelsFileFromConfig(config: AppConfig): ModelsFile {
    const remapped = remapConfigProviderIds(config);
    const providers: ModelsFile["providers"] = {};
    for (const [id, entry] of Object.entries(remapped.providers.entries)) {
      providers[id] = {
        type: entry.type,
        baseUrl: entry.baseUrl,
        models: entry.models ? [...entry.models] : [],
        apiKeyEnv: entry.apiKeyEnv,
      };
    }
    return { providers };
  }

  async function persistPiModelsFromConfig(config: AppConfig): Promise<void> {
    await writeModelsFile(piModelsPath, modelsFileFromConfig(config));
    if (options.piModels) {
      return;
    }
    liveModels = createAppModels({
      credentials: piCredentials,
      modelsFile: hydrateModelsFileApiKeyEnv(
        await readModelsFile(piModelsPath),
        remapConfigProviderIds(config),
      ),
    });
  }

  async function resolvePiConversationCredential(
    providerId: string,
  ): Promise<string | undefined> {
    const stored = await piCredentials.read(providerId);
    if (
      stored &&
      stored.type === "api_key" &&
      typeof stored.key === "string" &&
      stored.key.length > 0
    ) {
      return stored.key;
    }
    return firstEnvValue(
      conversationEnvNamesForProvider(
        providerId,
        remapConfigProviderIds(configService.get()),
      ),
    );
  }

  const hub = new RunHub();
  const permissionBroker = new PermissionBroker();
  const askUserBroker = new AskUserBroker();
  const requestLedger = new RequestLedger();
  const mcp = options.mcp ?? createMcpSupervisor();
  const generalMcp = options.generalMcp ?? createGeneralMcpSupervisor();

  function ovOnlyMcpConfig(config: AppConfig): AppConfig {
    const ov = config.mcpServers?.[OPENVIKING_SERVER_NAME];
    return {
      ...config,
      mcpServers: ov ? { [OPENVIKING_SERVER_NAME]: ov } : {},
    };
  }

  async function reconcileMcp(config: AppConfig): Promise<void> {
    await generalMcp.reconcile(config);
    await mcp.reconcile(ovOnlyMcpConfig(config));
  }

  const paths = options.openVikingDeps?.paths ?? defaultOpenVikingPaths();
  /** Skip onChange → reconcile while writeConfigPreset persists MCP URL. */
  let applyingPreset = false;
  const openViking =
    options.openViking ??
    createOpenVikingSupervisor({
      paths,
      resolveCredential:
        options.openVikingDeps?.resolveCredential ??
        (async (ref) => {
          const embeddingEnv =
            configService.get().openviking?.embedding?.apiKeyEnv;
          if (embeddingEnv && ref === embeddingEnv) {
            return credentials.resolve(ref);
          }
          return resolvePiConversationCredential(ref);
        }),
      ensureRuntime:
        options.openVikingDeps?.ensureRuntime ??
        createDefaultEnsureRuntime(paths.runtimeProjectDir),
      healthCheck:
        options.openVikingDeps?.healthCheck ??
        createDefaultOpenVikingHealthCheck(),
      spawnServer:
        options.openVikingDeps?.spawnServer ??
        createDefaultSpawnServer(paths.runtimeProjectDir),
      readyTimeoutMs: options.openVikingDeps?.readyTimeoutMs,
      writeConfigPreset: (mutate) => {
        applyingPreset = true;
        try {
          configService.set(mutate(configService.get()));
        } finally {
          applyingPreset = false;
        }
      },
    });

  /**
   * Trailing coalesce: never drop a newer config while reconcile runs.
   * After the current pass finishes, re-run with the latest queued config.
   */
  let reconciling = false;
  let pendingConfig: AppConfig | null = null;

  async function reconcileAll(config: AppConfig): Promise<void> {
    pendingConfig = config;
    if (reconciling) {
      // Let OV see the latest immediately so an in-flight enable can abandon.
      void openViking.reconcile(config).catch(() => undefined);
      return;
    }
    reconciling = true;
    try {
      while (pendingConfig) {
        const next = pendingConfig;
        pendingConfig = null;
        await openViking.reconcile(next);
        await reconcileMcp(configService.get());
      }
    } finally {
      reconciling = false;
      if (pendingConfig) {
        void reconcileAll(pendingConfig).catch((error) => {
          console.warn(
            "[openviking/mcp] trailing reconcile failed:",
            error instanceof Error ? error.message : error,
          );
        });
      }
    }
  }

  // Do not block listen on OV sync / MCP connect.
  // Status starts empty/connecting; settings + first run see tools once reconcile finishes.
  if (!options.skipOpenVikingReconcile || !options.skipMcpReconcile) {
    void (async () => {
      try {
        if (!options.skipOpenVikingReconcile && !options.skipMcpReconcile) {
          await reconcileAll(configService.get());
        } else if (!options.skipOpenVikingReconcile) {
          await openViking.reconcile(configService.get());
        } else {
          await reconcileMcp(configService.get());
        }
      } catch (error) {
        console.warn(
          "[openviking/mcp] initial reconcile failed:",
          error instanceof Error ? error.message : error,
        );
      }
    })();
  }

  const unsubscribeConfig = configService.onChange((config) => {
    if (applyingPreset) return;
    void reconcileAll(config).catch((error) => {
      console.warn(
        "[openviking/mcp] reconcile after config change failed:",
        error instanceof Error ? error.message : error,
      );
    });
  });

  const memory =
    options.memory ??
    createMemoryConsolidator({
      getConfig: () => configService.get(),
      getOpenVikingStatus: () => openViking.getStatus(),
      getOpenVikingPort: () => mcp.getPort(OPENVIKING_SERVER_NAME),
      completeText: ({ system, user, signal }) =>
        completeText({
          models: runtimeModels,
          modelRef: configService.get().agents.default.model,
          system,
          user,
          signal,
        }),
    });

  const memoryRecaller =
    options.memoryRecaller ??
    createMemoryRecaller({
      getConfig: () => configService.get(),
      getOpenVikingStatus: () => openViking.getStatus(),
      getOpenVikingPort: () => mcp.getPort(OPENVIKING_SERVER_NAME),
    });

  const memoryBrowser = createMemoryBrowser({
    getOpenVikingStatus: () => openViking.getStatus(),
    getOpenVikingPort: () => mcp.getPort(OPENVIKING_SERVER_NAME),
  });

  const instanceToken =
    options.instanceToken ?? process.env.AGENT2026_INSTANCE_TOKEN?.trim();
  const instanceId =
    options.instanceId ?? process.env.AGENT2026_INSTANCE_ID?.trim();

  const app = Fastify({ logger: false, bodyLimit: 24 * 1024 * 1024 });
  app.addHook("onRequest", async (request, reply) => {
    await enforceInstanceAuth(request, reply, instanceToken || undefined);
  });
  app.addHook("onClose", async () => {
    unsubscribeConfig();
    await flushSidecarWrites();
    await memory.shutdown().catch(() => undefined);
    await openViking.shutdown().catch(() => undefined);
    await generalMcp.shutdown().catch(() => undefined);
    await mcp.shutdown().catch(() => undefined);
    db.close();
  });

  // Electron renderer (vite) is http://localhost:5173 while the API is
  // http://127.0.0.1:9800 — browsers treat that as cross-origin.
  await app.register(cors, {
    origin: (origin, callback) => {
      callback(
        null,
        isAllowedCorsOrigin(origin, {
          // Packaged Electron file:// pages send Origin: null. Only trust that
          // opaque origin when the desktop instance token is required.
          allowOpaqueOrigin: Boolean(instanceToken),
        }),
      );
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });

  await app.register(websocket, {
    options: { maxPayload: 24 * 1024 * 1024 },
  });

  registerHealthRoutes(app, { version, instanceId: instanceId || undefined });
  registerSystemRoutes(app, {
    version,
    configPath: configService.path,
    credentialsPath: piAuthPath,
  });
  registerModelsRoutes(app, {
    getConfig: () => configService.get(),
    models: runtimeModels,
  });
  packageStore.setConfirmHandler(async (sessionId, title, message) =>
    packageConfirms.wait(sessionId, title, message),
  );
  registerPackageRoutes(app, {
    store: packageStore,
    confirms: packageConfirms,
    appendSessionMessages: (sessionId, messages) =>
      sessionStore.appendMessages(sessionId, messages),
  });
  registerConfigRoutes(app, {
    getConfig: () => configService.get(),
    setConfig: async (next) => {
      const previous = configService.get();
      const remapped = remapConfigProviderIds(next);
      configService.set(remapped);
      permissionBroker.clearAllows();
      if (providerCatalogChanged(previous, remapped)) {
        await persistPiModelsFromConfig(remapped);
      }
    },
  });
  registerMcpRoutes(app, { generalMcp, mcp });
  registerOpenVikingRoutes(app, {
    openViking,
    retry: async () => {
      await reconcileAll(configService.get());
      return openViking.getStatus();
    },
  });
  registerMemoryRoutes(app, {
    memory,
    memoryRecaller,
    memoryBrowser,
    sessionStore,
    migrationFailed: sessionMigrationFailed,
  });
  registerCredentialRoutes(app, {
    store: credentials,
    piCredentials,
    getConfig: () => configService.get(),
  });
  registerWorkspaceRoutes(app, {
    trust: trustStore,
    defaultPath: workspaceRoot,
    requireTrust: requireWorkspaceTrust,
  });
  registerPrivacyRoutes(app, {
    getConfig: () => configService.get(),
    credentialsPath: piAuthPath,
  });
  registerSetupRoutes(app, {
    getConfig: () => configService.get(),
    setConfig: (next) => {
      configService.set(next);
    },
    models: runtimeModels,
    piCredentials,
    trust: trustStore,
    configPath,
  });
  registerSessionsRoutes(app, {
    sessionStore,
    hub,
    tracePort,
    memoryRecaller,
    migrationFailed: sessionMigrationFailed,
    getConfig: () => configService.get(),
    models: runtimeModels,
    workspaceRoot,
    trust: trustStore,
    requireTrust: requireWorkspaceTrust,
    permissionBroker,
  });
  registerRunRoutes(app, {
    getConfig: () => configService.get(),
    sessionStore,
    tracePort,
    hub,
    permissionBroker,
    askUserBroker,
    models: runtimeModels,
    workspaceRoot,
    trust: trustStore,
    requireTrust: requireWorkspaceTrust,
    migrationFailed: sessionMigrationFailed,
    generalMcp,
    memory,
    memoryRecaller,
    requestLedger,
    packageStore,
  });
  registerTraceRoutes(app, {
    sessionStore,
    tracePort,
    migrationFailed: sessionMigrationFailed,
  });

  // Expose for status routes and tests.
  app.decorate("mcpSupervisor", mcp);
  app.decorate("generalMcpSupervisor", generalMcp);
  app.decorate("openVikingSupervisor", openViking);

  return app;
}

declare module "fastify" {
  interface FastifyInstance {
    mcpSupervisor: McpSupervisor;
    generalMcpSupervisor: GeneralMcpSupervisor;
    openVikingSupervisor: OpenVikingSupervisor;
  }
}
