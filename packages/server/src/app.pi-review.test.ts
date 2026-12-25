import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stringify as stringifyYaml } from "yaml";
import { defaultAppConfig } from "@agent2026/shared";
import { createApp } from "./app.js";
import { piTestPaths } from "./pi/test-runtime.js";

describe("Pi credential and remapped models review fixes", () => {
  let dir = "";
  const envSnapshot = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    WORK_OPENAI_KEY: process.env.WORK_OPENAI_KEY,
  };

  afterEach(async () => {
    if (envSnapshot.OPENAI_API_KEY === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = envSnapshot.OPENAI_API_KEY;
    }
    if (envSnapshot.ANTHROPIC_API_KEY === undefined) {
      delete process.env.ANTHROPIC_API_KEY;
    } else {
      process.env.ANTHROPIC_API_KEY = envSnapshot.ANTHROPIC_API_KEY;
    }
    if (envSnapshot.DEEPSEEK_API_KEY === undefined) {
      delete process.env.DEEPSEEK_API_KEY;
    } else {
      process.env.DEEPSEEK_API_KEY = envSnapshot.DEEPSEEK_API_KEY;
    }
    if (envSnapshot.WORK_OPENAI_KEY === undefined) {
      delete process.env.WORK_OPENAI_KEY;
    } else {
      process.env.WORK_OPENAI_KEY = envSnapshot.WORK_OPENAI_KEY;
    }
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = "";
    }
  });

  it("maps OpenViking chat from Pi auth while embedding still comes from yaml", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    dir = await mkdtemp(join(tmpdir(), "agent2026-ov-pi-auth-"));
    const paths = piTestPaths(dir);
    const ovRoot = join(dir, "openviking");
    const ovPaths = {
      rootDir: ovRoot,
      confPath: join(ovRoot, "ov.conf"),
      dataDir: join(ovRoot, "data"),
      runtimeProjectDir: join(ovRoot, "runtime"),
    };

    const chatSecret = "sk-pi-auth-chat-only";
    const embedSecret = "sk-yaml-embed-only";

    const config = defaultAppConfig();
    config.openviking = {
      embedding: {
        baseUrl: "https://example.invalid/v1",
        model: "embed-model",
        apiKeyEnv: "OV_EMBEDDING_API_KEY",
      },
    };
    await writeFile(join(dir, "config.yaml"), stringifyYaml(config), "utf8");
    await writeFile(
      join(dir, "credentials.yaml"),
      stringifyYaml({ OV_EMBEDDING_API_KEY: embedSecret }),
      "utf8",
    );
    await mkdir(join(dir, "pi"), { recursive: true });
    await writeFile(
      paths.piAuthPath,
      `${JSON.stringify({ openai: { type: "api_key", key: chatSecret } }, null, 2)}\n`,
      "utf8",
    );
    await writeFile(
      join(dir, "pi", ".imported-legacy.json"),
      `${JSON.stringify({ done: true })}\n`,
      "utf8",
    );

    const app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      ...paths,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
      openVikingDeps: {
        paths: ovPaths,
        ensureRuntime: async () => undefined,
        healthCheck: async () => true,
        spawnServer: async () => ({
          pid: 1,
          kill: async () => undefined,
        }),
      },
    });

    try {
      const enabled = {
        ...config,
        mcpServers: {
          openviking: {
            transport: "http" as const,
            url: "http://127.0.0.1:1933/mcp",
            httpSubtype: "streamable" as const,
            enabled: true,
          },
        },
        agents: {
          ...config.agents,
          default: {
            ...config.agents.default,
            tools: {
              ...config.agents.default.tools,
              mcpServers: ["openviking"],
            },
          },
        },
      };

      const put = await app.inject({
        method: "PUT",
        url: "/config",
        payload: enabled,
      });
      expect(put.statusCode).toBe(200);

      await vi.waitFor(async () => {
        const status = await app.inject({
          method: "GET",
          url: "/openviking/status",
        });
        expect(status.json<{ status: string }>().status).not.toBe("starting");
      });

      const ovStatus = await app.inject({
        method: "GET",
        url: "/openviking/status",
      });
      expect(ovStatus.json<{ status: string; lastError?: string }>()).toMatchObject({
        status: "ready",
      });

      const conf = JSON.parse(await readFile(ovPaths.confPath, "utf8")) as {
        vlm?: { api_key?: string };
        embedding?: { dense?: { api_key?: string } };
      };
      expect(conf.vlm?.api_key).toBe(chatSecret);
      expect(conf.embedding?.dense?.api_key).toBe(embedSecret);

      const listed = await app.inject({ method: "GET", url: "/credentials" });
      expect(JSON.stringify(listed.json())).not.toContain(chatSecret);
      expect(JSON.stringify(listed.json())).not.toContain(embedSecret);
    } finally {
      await app.close();
    }
  });

  it("OpenViking chat credential for a custom provider uses that provider apiKeyEnv", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.OPENAI_API_KEY = "sk-openai-must-not-leak";
    process.env.DEEPSEEK_API_KEY = "sk-deepseek-ov-chat";

    dir = await mkdtemp(join(tmpdir(), "agent2026-ov-deepseek-auth-"));
    const paths = piTestPaths(dir);
    const ovRoot = join(dir, "openviking");
    const ovPaths = {
      rootDir: ovRoot,
      confPath: join(ovRoot, "ov.conf"),
      dataDir: join(ovRoot, "data"),
      runtimeProjectDir: join(ovRoot, "runtime"),
    };

    const embedSecret = "sk-yaml-embed-only";
    const config = defaultAppConfig();
    config.providers.default = "deepseek";
    config.providers.entries = {
      deepseek: {
        type: "openai_compatible",
        baseUrl: "https://api.deepseek.com/v1",
        apiKeyEnv: "DEEPSEEK_API_KEY",
        models: ["deepseek-chat"],
      },
    };
    config.agents.default.model = "deepseek/deepseek-chat";
    config.openviking = {
      embedding: {
        baseUrl: "https://example.invalid/v1",
        model: "embed-model",
        apiKeyEnv: "OV_EMBEDDING_API_KEY",
      },
    };
    await writeFile(join(dir, "config.yaml"), stringifyYaml(config), "utf8");
    await writeFile(
      join(dir, "credentials.yaml"),
      stringifyYaml({ OV_EMBEDDING_API_KEY: embedSecret }),
      "utf8",
    );
    await mkdir(join(dir, "pi"), { recursive: true });
    await writeFile(
      join(dir, "pi", ".imported-legacy.json"),
      `${JSON.stringify({ done: true })}\n`,
      "utf8",
    );

    const app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      ...paths,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
      openVikingDeps: {
        paths: ovPaths,
        ensureRuntime: async () => undefined,
        healthCheck: async () => true,
        spawnServer: async () => ({
          pid: 1,
          kill: async () => undefined,
        }),
      },
    });

    try {
      const enabled = {
        ...config,
        mcpServers: {
          openviking: {
            transport: "http" as const,
            url: "http://127.0.0.1:1933/mcp",
            httpSubtype: "streamable" as const,
            enabled: true,
          },
        },
        agents: {
          ...config.agents,
          default: {
            ...config.agents.default,
            tools: {
              ...config.agents.default.tools,
              mcpServers: ["openviking"],
            },
          },
        },
      };

      const put = await app.inject({
        method: "PUT",
        url: "/config",
        payload: enabled,
      });
      expect(put.statusCode).toBe(200);

      await vi.waitFor(async () => {
        const status = await app.inject({
          method: "GET",
          url: "/openviking/status",
        });
        expect(status.json<{ status: string }>().status).not.toBe("starting");
      });

      const ovStatus = await app.inject({
        method: "GET",
        url: "/openviking/status",
      });
      expect(ovStatus.json<{ status: string; lastError?: string }>()).toMatchObject({
        status: "ready",
      });

      const conf = JSON.parse(await readFile(ovPaths.confPath, "utf8")) as {
        vlm?: { api_key?: string };
      };
      expect(conf.vlm?.api_key).toBe("sk-deepseek-ov-chat");
      expect(conf.vlm?.api_key).not.toBe("sk-openai-must-not-leak");
    } finally {
      await app.close();
    }
  });

  it("OpenViking chat credential for official openai with WORK_OPENAI_KEY falls back to OPENAI_API_KEY", async () => {
    delete process.env.WORK_OPENAI_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.OPENAI_API_KEY = "sk-openai-ov-fallback";

    dir = await mkdtemp(join(tmpdir(), "agent2026-ov-work-openai-"));
    const paths = piTestPaths(dir);
    const ovRoot = join(dir, "openviking");
    const ovPaths = {
      rootDir: ovRoot,
      confPath: join(ovRoot, "ov.conf"),
      dataDir: join(ovRoot, "data"),
      runtimeProjectDir: join(ovRoot, "runtime"),
    };

    const embedSecret = "sk-yaml-embed-only";
    const config = defaultAppConfig();
    config.providers.entries.openai = {
      type: "openai_compatible",
      baseUrl: "https://api.openai.com/v1",
      apiKeyEnv: "WORK_OPENAI_KEY",
      models: ["gpt-4.1"],
    };
    config.openviking = {
      embedding: {
        baseUrl: "https://example.invalid/v1",
        model: "embed-model",
        apiKeyEnv: "OV_EMBEDDING_API_KEY",
      },
    };
    await writeFile(join(dir, "config.yaml"), stringifyYaml(config), "utf8");
    await writeFile(
      join(dir, "credentials.yaml"),
      stringifyYaml({ OV_EMBEDDING_API_KEY: embedSecret }),
      "utf8",
    );
    await mkdir(join(dir, "pi"), { recursive: true });
    await writeFile(
      join(dir, "pi", ".imported-legacy.json"),
      `${JSON.stringify({ done: true })}\n`,
      "utf8",
    );

    const app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      ...paths,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
      openVikingDeps: {
        paths: ovPaths,
        ensureRuntime: async () => undefined,
        healthCheck: async () => true,
        spawnServer: async () => ({
          pid: 1,
          kill: async () => undefined,
        }),
      },
    });

    try {
      const enabled = {
        ...config,
        mcpServers: {
          openviking: {
            transport: "http" as const,
            url: "http://127.0.0.1:1933/mcp",
            httpSubtype: "streamable" as const,
            enabled: true,
          },
        },
        agents: {
          ...config.agents,
          default: {
            ...config.agents.default,
            tools: {
              ...config.agents.default.tools,
              mcpServers: ["openviking"],
            },
          },
        },
      };

      const put = await app.inject({
        method: "PUT",
        url: "/config",
        payload: enabled,
      });
      expect(put.statusCode).toBe(200);

      await vi.waitFor(async () => {
        const status = await app.inject({
          method: "GET",
          url: "/openviking/status",
        });
        expect(status.json<{ status: string }>().status).not.toBe("starting");
      });

      const ovStatus = await app.inject({
        method: "GET",
        url: "/openviking/status",
      });
      expect(ovStatus.json<{ status: string; lastError?: string }>()).toMatchObject({
        status: "ready",
      });

      const conf = JSON.parse(await readFile(ovPaths.confPath, "utf8")) as {
        vlm?: { api_key?: string };
      };
      expect(conf.vlm?.api_key).toBe("sk-openai-ov-fallback");
    } finally {
      await app.close();
    }
  });

  it("non-provider PUT /config leaves remapped models.json provider ids intact", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-remap-models-"));
    const paths = piTestPaths(dir);

    const config = defaultAppConfig();
    config.providers.default = "custom";
    config.providers.entries = {
      custom: {
        type: "openai_compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKeyEnv: "OPENAI_API_KEY",
        models: ["gpt-4.1"],
      },
    };
    config.agents.default.model = "custom/gpt-4.1";
    await writeFile(join(dir, "config.yaml"), stringifyYaml(config), "utf8");
    await mkdir(join(dir, "pi"), { recursive: true });
    await writeFile(
      paths.piModelsPath,
      `${JSON.stringify(
        {
          providers: {
            openai: {
              type: "openai_compatible",
              baseUrl: "https://api.openai.com/v1",
              models: ["gpt-4.1"],
            },
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    await writeFile(
      join(dir, "pi", ".imported-legacy.json"),
      `${JSON.stringify({ done: true })}\n`,
      "utf8",
    );

    const app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      ...paths,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });

    try {
      const next = {
        ...config,
        permissions: {
          ...config.permissions,
          mode: "ask_all" as const,
        },
      };
      const put = await app.inject({
        method: "PUT",
        url: "/config",
        payload: next,
      });
      expect(put.statusCode).toBe(200);

      const modelsJson = JSON.parse(
        await readFile(paths.piModelsPath, "utf8"),
      ) as { providers?: Record<string, unknown> };
      expect(modelsJson.providers?.openai).toBeDefined();
      expect(modelsJson.providers?.custom).toBeUndefined();

      const saved = await app.inject({ method: "GET", url: "/config" });
      expect(saved.json<{ providers: { default: string } }>().providers.default).toBe(
        "openai",
      );
    } finally {
      await app.close();
    }
  });

  it("provider catalog save remaps ids and still persists custom OpenAI-compatible baseUrl", async () => {
    dir = await mkdtemp(join(tmpdir(), "agent2026-remap-save-"));
    const paths = piTestPaths(dir);

    const config = defaultAppConfig();
    config.providers.default = "custom";
    config.providers.entries = {
      custom: {
        type: "openai_compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKeyEnv: "OPENAI_API_KEY",
        models: ["gpt-4.1"],
      },
    };
    config.agents.default.model = "custom/gpt-4.1";
    await writeFile(join(dir, "config.yaml"), stringifyYaml(config), "utf8");
    await mkdir(join(dir, "pi"), { recursive: true });
    await writeFile(
      paths.piModelsPath,
      `${JSON.stringify(
        {
          providers: {
            openai: {
              type: "openai_compatible",
              baseUrl: "https://api.openai.com/v1",
              models: ["gpt-4.1"],
            },
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    await writeFile(
      join(dir, "pi", ".imported-legacy.json"),
      `${JSON.stringify({ done: true })}\n`,
      "utf8",
    );

    const app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      ...paths,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });

    try {
      const remappedSave = defaultAppConfig();
      remappedSave.providers.default = "openai";
      remappedSave.providers.entries.openai = {
        type: "openai_compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKeyEnv: "OPENAI_API_KEY",
        models: ["gpt-4.1", "gpt-4.1-mini"],
      };
      remappedSave.agents.default.model = "openai/gpt-4.1-mini";

      const putRemapped = await app.inject({
        method: "PUT",
        url: "/config",
        payload: remappedSave,
      });
      expect(putRemapped.statusCode).toBe(200);
      expect(
        putRemapped.json<{ providers: { default: string } }>().providers.default,
      ).toBe("openai");

      const afterRemap = JSON.parse(
        await readFile(paths.piModelsPath, "utf8"),
      ) as {
        providers?: Record<string, { models?: string[] }>;
      };
      expect(afterRemap.providers?.openai?.models).toEqual([
        "gpt-4.1",
        "gpt-4.1-mini",
      ]);
      expect(afterRemap.providers?.custom).toBeUndefined();

      const customLocal = defaultAppConfig();
      customLocal.providers.default = "custom";
      customLocal.providers.entries = {
        custom: {
          type: "openai_compatible",
          baseUrl: "http://127.0.0.1:11434/v1",
          apiKeyEnv: "OPENAI_API_KEY",
          models: ["local-model"],
        },
      };
      customLocal.agents.default.model = "custom/local-model";

      const putCustom = await app.inject({
        method: "PUT",
        url: "/config",
        payload: customLocal,
      });
      expect(putCustom.statusCode).toBe(200);

      const afterCustom = JSON.parse(
        await readFile(paths.piModelsPath, "utf8"),
      ) as {
        providers?: Record<string, { baseUrl?: string; models?: string[] }>;
      };
      expect(afterCustom.providers?.custom).toMatchObject({
        baseUrl: "http://127.0.0.1:11434/v1",
        models: ["local-model"],
      });
    } finally {
      await app.close();
    }
  });
});
