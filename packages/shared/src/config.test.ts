import { describe, expect, it } from "vitest";
import { defaultAppConfig, parseAppConfig } from "./config.js";

describe("parseAppConfig", () => {
  it("rejects missing providers.entries", () => {
    expect(() =>
      parseAppConfig({
        providers: { default: "openai", entries: {} },
        agents: {
          default: {
            model: "openai/gpt-4.1",
            systemPrompt: "hi",
            tools: { builtin: [], mcpServers: [], sidecars: [] },
          },
        },
        permissions: { mode: "default", allowlist: [] },
        a2a: { enabled: false },
      }),
    ).toThrow();
  });

  it("parses valid default config", () => {
    const config = parseAppConfig(defaultAppConfig());
    expect(config.providers.default).toBe("openai");
    expect(config.providers.entries.openai?.type).toBe("openai_compatible");
    expect(config.providers.entries.openai?.apiKeyEnv).toBe("OPENAI_API_KEY");
    expect(config.agents.default.tools.builtin).toContain("read_file");
    expect(config.permissions.mode).toBe("default");
  });

  it("rejects agent mcpServers refs when top-level mcpServers block is missing", () => {
    expect(() =>
      parseAppConfig({
        providers: {
          default: "openai",
          entries: {
            openai: {
              type: "openai_compatible",
              baseUrl: "https://api.openai.com/v1",
              apiKeyEnv: "OPENAI_API_KEY",
            },
          },
        },
        agents: {
          default: {
            model: "openai/gpt-4.1",
            systemPrompt: "hi",
            tools: { builtin: [], mcpServers: ["filesystem"], sidecars: [] },
          },
        },
        permissions: { mode: "default", allowlist: [] },
        a2a: { enabled: false },
      }),
    ).toThrow(/mcpServers block is missing/);
  });

  it("rejects agent mcpServers refs to unknown server names", () => {
    expect(() =>
      parseAppConfig({
        providers: {
          default: "openai",
          entries: {
            openai: {
              type: "openai_compatible",
              baseUrl: "https://api.openai.com/v1",
              apiKeyEnv: "OPENAI_API_KEY",
            },
          },
        },
        agents: {
          default: {
            model: "openai/gpt-4.1",
            systemPrompt: "hi",
            tools: { builtin: [], mcpServers: ["filesystem"], sidecars: [] },
          },
        },
        mcpServers: {},
        permissions: { mode: "default", allowlist: [] },
        a2a: { enabled: false },
      }),
    ).toThrow(/unknown mcpServers entry.*filesystem/);
  });

  it("accepts stdio and http mcpServers and defaults enabled to true", () => {
    const config = parseAppConfig({
      providers: {
        default: "openai",
        entries: {
          openai: {
            type: "openai_compatible",
            baseUrl: "https://api.openai.com/v1",
            apiKeyEnv: "OPENAI_API_KEY",
          },
        },
      },
      agents: {
        default: {
          model: "openai/gpt-4.1",
          systemPrompt: "hi",
          tools: {
            builtin: [],
            mcpServers: ["filesystem", "openviking"],
            sidecars: [],
          },
        },
      },
      mcpServers: {
        filesystem: {
          transport: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
        },
        openviking: {
          transport: "http",
          url: "http://localhost:1933/mcp",
        },
      },
      permissions: { mode: "default", allowlist: [] },
      a2a: { enabled: false },
    });

    expect(config.mcpServers?.filesystem).toMatchObject({
      transport: "stdio",
      command: "npx",
      enabled: true,
    });
    expect(config.mcpServers?.openviking).toMatchObject({
      transport: "http",
      url: "http://localhost:1933/mcp",
      enabled: true,
      httpSubtype: "streamable",
    });
  });

  it("rejects http mcpServers missing url", () => {
    expect(() =>
      parseAppConfig({
        providers: {
          default: "openai",
          entries: {
            openai: {
              type: "openai_compatible",
              baseUrl: "https://api.openai.com/v1",
              apiKeyEnv: "OPENAI_API_KEY",
            },
          },
        },
        agents: {
          default: {
            model: "openai/gpt-4.1",
            systemPrompt: "hi",
            tools: { builtin: [], mcpServers: [], sidecars: [] },
          },
        },
        mcpServers: {
          bad: { transport: "http" },
        },
        permissions: { mode: "default", allowlist: [] },
        a2a: { enabled: false },
      }),
    ).toThrow();
  });

  it("rejects unknown mcp transport", () => {
    expect(() =>
      parseAppConfig({
        providers: {
          default: "openai",
          entries: {
            openai: {
              type: "openai_compatible",
              baseUrl: "https://api.openai.com/v1",
              apiKeyEnv: "OPENAI_API_KEY",
            },
          },
        },
        agents: {
          default: {
            model: "openai/gpt-4.1",
            systemPrompt: "hi",
            tools: { builtin: [], mcpServers: [], sidecars: [] },
          },
        },
        mcpServers: {
          bad: { transport: "websocket", command: "x", args: [] },
        },
        permissions: { mode: "default", allowlist: [] },
        a2a: { enabled: false },
      }),
    ).toThrow();
  });

  it("accepts optional openviking model overrides", () => {
    const config = parseAppConfig({
      ...defaultAppConfig(),
      openviking: {
        embeddingModel: "text-embedding-3-small",
        vlmModel: "gpt-4.1",
        embeddingDimension: 1536,
      },
    });
    expect(config.openviking?.embeddingModel).toBe("text-embedding-3-small");
  });

  it("accepts independent openviking.embedding endpoint", () => {
    const config = parseAppConfig({
      ...defaultAppConfig(),
      openviking: {
        embedding: {
          baseUrl: "https://api.openai.com/v1",
          model: "text-embedding-3-small",
          apiKeyEnv: "OPENVIKING_EMBEDDING_API_KEY",
          dimension: 1536,
          provider: "openai",
        },
        autoDistill: true,
      },
    });
    expect(config.openviking?.embedding).toMatchObject({
      baseUrl: "https://api.openai.com/v1",
      model: "text-embedding-3-small",
      apiKeyEnv: "OPENVIKING_EMBEDDING_API_KEY",
      dimension: 1536,
      provider: "openai",
    });
  });

  it("rejects openviking.embedding when required subfields are missing", () => {
    expect(() =>
      parseAppConfig({
        ...defaultAppConfig(),
        openviking: {
          embedding: {
            baseUrl: "https://api.openai.com/v1",
            model: "text-embedding-3-small",
          },
        },
      }),
    ).toThrow();
  });

  it("still accepts deprecated flat embeddingModel alongside nesting", () => {
    const config = parseAppConfig({
      ...defaultAppConfig(),
      openviking: {
        embeddingModel: "text-embedding-3-small",
        embeddingDimension: 1536,
      },
    });
    expect(config.openviking?.embeddingModel).toBe("text-embedding-3-small");
    expect(config.openviking?.embeddingDimension).toBe(1536);
  });

  it("defaults autoDistill to true when openviking block omits it", () => {
    const config = parseAppConfig({
      ...defaultAppConfig(),
      openviking: { embeddingModel: "text-embedding-3-small" },
    });
    expect(config.openviking?.autoDistill).toBe(true);
  });

  it("accepts autoDistill false", () => {
    const config = parseAppConfig({
      ...defaultAppConfig(),
      openviking: { autoDistill: false },
    });
    expect(config.openviking?.autoDistill).toBe(false);
  });

  it("defaults autoRecall to true when openviking block omits it", () => {
    const config = parseAppConfig({
      ...defaultAppConfig(),
      openviking: { autoDistill: true },
    });
    expect(config.openviking?.autoRecall).toBe(true);
  });

  it("accepts autoRecall false", () => {
    const config = parseAppConfig({
      ...defaultAppConfig(),
      openviking: { autoRecall: false },
    });
    expect(config.openviking?.autoRecall).toBe(false);
  });

  it("accepts a saved thinkingLevel", () => {
    const base = defaultAppConfig();
    const config = parseAppConfig({
      ...base,
      agents: {
        default: {
          ...base.agents.default,
          thinkingLevel: "low",
        },
      },
    });
    expect(config.agents.default.thinkingLevel).toBe("low");
  });

  it("treats a missing thinkingLevel as off at read time", () => {
    const config = parseAppConfig(defaultAppConfig());
    expect(config.agents.default.thinkingLevel ?? "off").toBe("off");
  });

  it("rejects an unknown thinkingLevel", () => {
    const base = defaultAppConfig();
    expect(() =>
      parseAppConfig({
        ...base,
        agents: {
          default: {
            ...base.agents.default,
            thinkingLevel: "turbo",
          },
        },
      }),
    ).toThrow();
  });

  it("fills resource limit defaults when the block is omitted", () => {
    const config = parseAppConfig(defaultAppConfig());
    expect(config.resources.maxFileBytes).toBe(1_048_576);
    expect(config.resources.runTimeoutMs).toBe(180_000);
    expect(config.resources.noProgressLimit).toBe(3);
    expect(config.resources.http.allowHosts).toEqual([]);
    expect(config.resources.http.maxRedirects).toBe(3);
  });

  it("rejects illegal mcpServers key characters", () => {
    expect(() =>
      parseAppConfig({
        providers: {
          default: "openai",
          entries: {
            openai: {
              type: "openai_compatible",
              baseUrl: "https://api.openai.com/v1",
              apiKeyEnv: "OPENAI_API_KEY",
            },
          },
        },
        agents: {
          default: {
            model: "openai/gpt-4.1",
            systemPrompt: "hi",
            tools: { builtin: [], mcpServers: [], sidecars: [] },
          },
        },
        mcpServers: {
          "bad name": {
            transport: "stdio",
            command: "npx",
            args: [],
          },
        },
        permissions: { mode: "default", allowlist: [] },
        a2a: { enabled: false },
      }),
    ).toThrow(/must match/);
  });
});
