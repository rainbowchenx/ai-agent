import type { AgentTool } from "@earendil-works/pi-agent-core";
import { createJiti } from "jiti";
import { fileURLToPath } from "node:url";
import {
  createExtensionApi,
  createExtensionContext,
  type CollectedExtension,
  type ExtensionHost,
  type ExtensionToolDefinition,
} from "./extension-api.js";

const LOAD_TIMEOUT_MS = 10_000;
const COMPAT_MODULE = fileURLToPath(new URL("./extension-compat.cjs", import.meta.url));
const TUI_STUB = fileURLToPath(new URL("./extension-tui-compat.cjs", import.meta.url));

export type LoadedCommand = {
  name: string;
  description: string;
  packageName: string;
  run: (
    args: string,
    options: { sessionId?: string },
  ) => Promise<{ text: string; notices: string[] }>;
};

export type LoadedPackageExtensions = {
  tools: AgentTool[];
  commands: LoadedCommand[];
  warnings: string[];
  dispose: () => void;
};

export async function loadPackageExtensions(options: {
  packageDir: string;
  packageName: string;
  entries: string[];
  host: ExtensionHost;
  sessionId?: string;
}): Promise<LoadedPackageExtensions> {
  const tools: AgentTool[] = [];
  const commands: LoadedCommand[] = [];
  const warnings: string[] = [];

  for (const entry of options.entries) {
    try {
      const loaded = await loadOneExtension({
        ...options,
        entry,
      });
      tools.push(...loaded.tools);
      commands.push(...loaded.commands);
      warnings.push(...loaded.warnings);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(`扩展加载失败：${message}`);
    }
  }

  return {
    tools,
    commands,
    warnings,
    dispose() {
      tools.length = 0;
      commands.length = 0;
    },
  };
}

async function loadOneExtension(options: {
  packageDir: string;
  packageName: string;
  entry: string;
  host: ExtensionHost;
}): Promise<{
  tools: AgentTool[];
  commands: LoadedCommand[];
  warnings: string[];
}> {
  const collected: CollectedExtension = {
    tools: [],
    commands: [],
    handlers: [],
    warnings: [],
  };
  const jiti = createJiti(options.entry, {
    alias: {
      "@earendil-works/pi-coding-agent": COMPAT_MODULE,
      "@mariozechner/pi-coding-agent": COMPAT_MODULE,
      "@earendil-works/pi-coding-agent/": COMPAT_MODULE,
      "@mariozechner/pi-coding-agent/": COMPAT_MODULE,
      "@earendil-works/pi-tui": TUI_STUB,
      "@mariozechner/pi-tui": TUI_STUB,
      "@earendil-works/pi-tui/": TUI_STUB,
      "@mariozechner/pi-tui/": TUI_STUB,
    },
    fsCache: false,
    moduleCache: false,
  });
  const mod = await withTimeout(
    jiti.import(options.entry),
    LOAD_TIMEOUT_MS,
    `扩展加载超时：${options.packageName}`,
  );
  const factory = resolveFactory(mod);
  const api = createExtensionApi({
    packageName: options.packageName,
    collected,
  });
  await withTimeout(
    Promise.resolve(factory(api)),
    LOAD_TIMEOUT_MS,
    `扩展启动超时：${options.packageName}`,
  );

  const startNotices: string[] = [];
  const startCtx = createExtensionContext({
    packageName: options.packageName,
    cwd: options.packageDir,
    notices: startNotices,
    warnings: collected.warnings,
    host: options.host,
  });
  for (const item of collected.handlers) {
    if (item.event !== "session_start") {
      continue;
    }
    await item.handler({ type: "session_start" }, startCtx);
  }

  return {
    tools: collected.tools.flatMap((definition) => {
      const tool = toAgentTool(
        definition,
        options.packageName,
        options.packageDir,
        collected.warnings,
        options.host,
      );
      return tool ? [tool] : [];
    }),
    commands: collected.commands.map(({ name, definition }) => ({
      name,
      description: definition.description?.trim() || name,
      packageName: options.packageName,
      async run(args, runOptions) {
        const notices: string[] = [];
        const ctx = createExtensionContext({
          packageName: options.packageName,
          sessionId: runOptions.sessionId,
          cwd: options.packageDir,
          notices,
          warnings: collected.warnings,
          host: options.host,
        });
        const result = await definition.handler(args, ctx);
        return {
          text: typeof result === "string" ? result : "",
          notices,
        };
      },
    })),
    warnings: collected.warnings,
  };
}

function toAgentTool(
  definition: ExtensionToolDefinition,
  packageName: string,
  packageDir: string,
  warnings: string[],
  host: ExtensionHost,
): AgentTool | null {
  const parameters = asJsonSchema(definition.parameters);
  if (!parameters) {
    warnings.push(`跳过参数无法识别的工具：${definition.name}`);
    return null;
  }
  return {
    name: definition.name,
    label: definition.label?.trim() || definition.name,
    description: definition.description?.trim() || definition.name,
    parameters: parameters ?? { type: "object", properties: {} },
    execute: async (toolCallId, params, signal) => {
      const notices: string[] = [];
      const ctx = createExtensionContext({
        packageName,
        cwd: packageDir,
        notices,
        warnings,
        host,
      });
      const result = await definition.execute(
        toolCallId,
        (params ?? {}) as Record<string, unknown>,
        signal,
        undefined,
        ctx,
      );
      const content = (result?.content ?? []).map((item) => ({
        type: "text" as const,
        text: item.text ?? "",
      }));
      if (notices.length > 0) {
        content.push({ type: "text", text: notices.join("\n") });
      }
      return {
        content,
        details: result?.details,
      };
    },
  };
}

function asJsonSchema(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") {
    return { type: "object", properties: {} };
  }
  const schema = value as Record<string, unknown>;
  if (schema.type === "object" || schema.properties) {
    return schema;
  }
  return null;
}

function resolveFactory(mod: unknown): (api: unknown) => unknown {
  if (typeof mod === "function") {
    return mod as (api: unknown) => unknown;
  }
  if (mod && typeof mod === "object" && "default" in mod) {
    const value = (mod as { default: unknown }).default;
    if (typeof value === "function") {
      return value as (api: unknown) => unknown;
    }
  }
  throw new Error("扩展没有导出默认函数");
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
