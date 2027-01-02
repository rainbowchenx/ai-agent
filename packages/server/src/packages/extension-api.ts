export type ExtensionNoticeLevel = "info" | "warning" | "error";

export type ExtensionUi = {
  notify: (message: string, level?: ExtensionNoticeLevel) => void;
  confirm: (title: string, message?: string) => Promise<boolean>;
  setStatus: (key: string, text?: string) => void;
  setWidget: (key: string, lines?: string[]) => void;
  setTitle: (title: string) => void;
  custom: (...args: unknown[]) => Promise<undefined>;
};

export type ExtensionContext = {
  ui: ExtensionUi;
  sessionId?: string;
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

export function createExtensionApi(options: {
  packageName: string;
  collected: CollectedExtension;
}): ExtensionApi {
  const { collected, packageName } = options;
  return {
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
  };
}

export function createExtensionContext(options: {
  packageName: string;
  sessionId?: string;
  notices: string[];
  warnings: string[];
  host: ExtensionHost;
}): ExtensionContext {
  const unsupported = (name: string) => {
    options.warnings.push(`${options.packageName} 使用了当前不支持的界面接口：${name}`);
  };
  return {
    sessionId: options.sessionId,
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
    },
  };
}
