import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ExtensionNoticeLevel = "info" | "warning" | "error";

export type ExtensionUi = {
  notify: (message: string, level?: ExtensionNoticeLevel) => void;
  confirm: (title: string, message?: string) => Promise<boolean>;
  setStatus: (key: string, text?: string) => void;
  setWidget: (key: string, lines?: string[]) => void;
  setTitle: (title: string) => void;
  custom: (...args: unknown[]) => Promise<undefined>;
  select: (title: string, options?: string[]) => Promise<undefined>;
  input: (title: string, placeholder?: string) => Promise<undefined>;
};

export type ExtensionContext = {
  ui: ExtensionUi;
  sessionId?: string;
  cwd: string;
  hasUI: boolean;
};

export type ExtensionToolDefinition = {
  name: string;
  label?: string;
  description?: string;
  parameters?: unknown;
  execute: (
    toolCallId: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
    onUpdate?: unknown,
    ctx?: ExtensionContext,
  ) => Promise<{
    content: Array<{ type: string; text?: string }>;
    details?: unknown;
  }>;
};

export type ExtensionCommandDefinition = {
  description?: string;
  handler: (args: string, ctx: ExtensionContext) => Promise<unknown> | unknown;
};

export type ExtensionApi = {
  registerTool: (definition: ExtensionToolDefinition) => void;
  registerCommand: (name: string, definition: ExtensionCommandDefinition) => void;
  on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => () => void;
  registerShortcut: (...args: unknown[]) => void;
  registerFlag: (...args: unknown[]) => void;
  sendUserMessage: (...args: unknown[]) => void;
  exec: (
    command: string,
    args?: string[],
    options?: { cwd?: string; timeout?: number },
  ) => Promise<{ code: number; stdout: string; stderr: string }>;
  events: {
    on: (...args: unknown[]) => () => void;
    emit: (...args: unknown[]) => void;
  };
  getAllTools: () => Array<{ name: string; description: string }>;
  setActiveTools: (...args: unknown[]) => void;
};

export type ExtensionHost = {
  confirm: (
    sessionId: string | undefined,
    title: string,
    message?: string,
  ) => Promise<boolean>;
};

export type CollectedExtension = {
  tools: ExtensionToolDefinition[];
  commands: Array<{ name: string; definition: ExtensionCommandDefinition }>;
  handlers: Array<{
    event: string;
    handler: (event: unknown, ctx: ExtensionContext) => unknown;
  }>;
  warnings: string[];
};

export function defineTool<T>(tool: T): T {
  return tool;
}

export class UserMessageComponent {
  text: string;
  constructor(text = "") {
    this.text = text;
  }
}

export type ExtensionUIContext = ExtensionUi;

export function isToolCallEventType(): boolean {
  return false;
}

export function getAgentDir(): string {
  return "";
}

export class SessionManager {}

export class SettingsManager {
  static create() {
    return new SettingsManager();
  }

  drainErrors() {
    return [];
  }
}

export class DynamicBorder {}

export const CONFIG_DIR_NAME = ".agent2026";

export function createExtensionApi(options: {
  packageName: string;
  collected: CollectedExtension;
}): ExtensionApi {
  const { collected, packageName } = options;
  const unsupported = (name: string) => {
    collected.warnings.push(`${packageName} 使用了当前不支持的扩展接口：${name}`);
  };
  const api: ExtensionApi = {
    registerTool(definition) {
      collected.tools.push(definition);
    },
    registerCommand(name, definition) {
      collected.commands.push({ name, definition });
    },
    on(event, handler) {
      collected.handlers.push({ event, handler });
      return () => {
        collected.handlers = collected.handlers.filter(
          (item) => item.handler !== handler,
        );
      };
    },
    registerShortcut() {
      collected.warnings.push(`${packageName} 使用了当前不支持的快捷键接口`);
    },
    registerFlag() {
      collected.warnings.push(`${packageName} 使用了当前不支持的启动参数接口`);
    },
    sendUserMessage() {
      unsupported("sendUserMessage");
    },
    async exec(command, args = [], execOptions) {
      try {
        const result = await execFileAsync(command, args, {
          cwd: execOptions?.cwd,
          timeout: execOptions?.timeout,
        });
        return {
          code: 0,
          stdout: String(result.stdout ?? ""),
          stderr: String(result.stderr ?? ""),
        };
      } catch (error) {
        const failed = error as {
          code?: number | string;
          stdout?: string;
          stderr?: string;
        };
        return {
          code: typeof failed.code === "number" ? failed.code : 1,
          stdout: String(failed.stdout ?? ""),
          stderr: String(failed.stderr ?? ""),
        };
      }
    },
    events: {
      on() {
        return () => undefined;
      },
      emit() {
        unsupported("events.emit");
      },
    },
    getAllTools() {
      return collected.tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? tool.name,
      }));
    },
    setActiveTools() {
      unsupported("setActiveTools");
    },
  };
  return new Proxy(api, {
    get(target, prop, receiver) {
      if (typeof prop === "symbol" || prop in target) {
        return Reflect.get(target, prop, receiver);
      }
      return () => {
        unsupported(String(prop));
        return undefined;
      };
    },
  });
}

export function createExtensionContext(options: {
  packageName: string;
  sessionId?: string;
  cwd?: string;
  notices: string[];
  warnings: string[];
  host: ExtensionHost;
}): ExtensionContext {
  const unsupported = (name: string) => {
    options.warnings.push(`${options.packageName} 使用了当前不支持的界面接口：${name}`);
  };
  return {
    sessionId: options.sessionId,
    cwd: options.cwd ?? process.cwd(),
    hasUI: false,
    ui: {
      notify(message) {
        options.notices.push(String(message));
      },
      confirm(title, message) {
        return options.host.confirm(options.sessionId, title, message);
      },
      setStatus() {
        unsupported("setStatus");
      },
      setWidget() {
        unsupported("setWidget");
      },
      setTitle() {
        unsupported("setTitle");
      },
      async custom() {
        unsupported("custom");
        return undefined;
      },
      async select() {
        unsupported("select");
        return undefined;
      },
      async input() {
        unsupported("input");
        return undefined;
      },
    },
  };
}
