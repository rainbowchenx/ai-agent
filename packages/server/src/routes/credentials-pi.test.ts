import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultAppConfig } from "@agent2026/shared";
import type {
  CredentialInfo,
  GetConfigResponse,
  ListCredentialsResponse,
} from "@agent2026/shared";
import { createApp } from "../app.js";
import { piTestPaths } from "../pi/test-runtime.js";

describe("Pi auth credentials HTTP", () => {
  let dir = "";
  const envSnapshot = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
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

  async function freshApp() {
    dir = await mkdtemp(join(tmpdir(), "agent2026-cred-pi-"));
    const paths = piTestPaths(dir);
    const app = await createApp({
      configPath: join(dir, "config.yaml"),
      credentialsPath: join(dir, "credentials.yaml"),
      dbPath: join(dir, "data.sqlite"),
      ...paths,
      skipMcpReconcile: true,
      skipOpenVikingReconcile: true,
    });
    return { app, paths };
  }

  it("PUT /credentials/:providerId then GET shows set without returning the raw key", async () => {
    const { app, paths } = await freshApp();
    const secret = "sk-secret-should-not-leak";

    try {
      const put = await app.inject({
        method: "PUT",
        url: "/credentials/openai",
        payload: { value: secret },
      });
      expect(put.statusCode).toBe(200);
      const putBody = put.json<CredentialInfo & { set?: boolean }>();
      expect(putBody.ref).toBe("openai");
      expect(putBody.set === true || putBody.configured === true).toBe(true);
      expect(JSON.stringify(put.json())).not.toContain(secret);
      expect(JSON.stringify(put.json())).not.toContain("sk-secret");

      const listed = await app.inject({ method: "GET", url: "/credentials" });
      expect(listed.statusCode).toBe(200);
      const listBody = listed.json<ListCredentialsResponse>();
      const openai = listBody.items.find((item) => item.ref === "openai");
      expect(openai).toBeDefined();
      expect(
        (openai as CredentialInfo & { set?: boolean }).set === true ||
          openai?.configured === true,
      ).toBe(true);
      expect(JSON.stringify(listBody)).not.toContain(secret);
      expect(JSON.stringify(listBody)).not.toContain("sk-secret");

      const got = await app.inject({
        method: "GET",
        url: "/credentials/openai",
      });
      expect(got.statusCode).toBe(200);
      const gotBody = got.json<CredentialInfo & { set?: boolean }>();
      expect(gotBody.ref).toBe("openai");
      expect(gotBody.set === true || gotBody.configured === true).toBe(true);
      expect(JSON.stringify(got.json())).not.toContain(secret);

      const authRaw = await readFile(paths.piAuthPath, "utf8");
      const authJson = JSON.parse(authRaw) as Record<
        string,
        { type?: string; key?: string }
      >;
      expect(authJson.openai).toEqual({ type: "api_key", key: secret });
    } finally {
      await app.close();
    }
  });

  it("PUT /credentials/:apiKeyEnv still persists OpenViking embedding keys in yaml", async () => {
    const { app } = await freshApp();
    const secret = "ov-embed-secret-should-not-leak";
    try {
      const config = defaultAppConfig();
      const withOv = {
        ...config,
        openviking: {
          embedding: {
            baseUrl: "https://example.invalid/v1",
            model: "embed-model",
            apiKeyEnv: "OV_EMBEDDING_API_KEY",
          },
        },
      };
      const putConfig = await app.inject({
        method: "PUT",
        url: "/config",
        payload: withOv,
      });
      expect(putConfig.statusCode).toBe(200);

      const put = await app.inject({
        method: "PUT",
        url: "/credentials/OV_EMBEDDING_API_KEY",
        payload: { value: secret },
      });
      expect(put.statusCode).toBe(200);
      expect(put.json<CredentialInfo>()).toMatchObject({
        ref: "OV_EMBEDDING_API_KEY",
        configured: true,
        writable: true,
      });
      expect(JSON.stringify(put.json())).not.toContain(secret);

      const listed = await app.inject({ method: "GET", url: "/credentials" });
      const body = listed.json<ListCredentialsResponse>();
      const ov = body.items.find((item) => item.ref === "OV_EMBEDDING_API_KEY");
      expect(ov?.configured).toBe(true);
      expect(JSON.stringify(body)).not.toContain(secret);

      const yaml = await readFile(join(dir, "credentials.yaml"), "utf8");
      expect(yaml).toContain(secret);
    } finally {
      await app.close();
    }
  });

  it("PUT /config persists custom OpenAI-compatible baseUrl in models.json", async () => {
    const { app, paths } = await freshApp();
    try {
      const next = defaultAppConfig();
      next.providers.default = "custom";
      next.providers.entries.custom = {
        type: "openai_compatible",
        baseUrl: "http://127.0.0.1:11434/v1",
        apiKeyEnv: "OPENAI_API_KEY",
        models: ["local-model"],
      };
      next.agents.default.model = "custom/local-model";

      const put = await app.inject({
        method: "PUT",
        url: "/config",
        payload: next,
      });
      expect(put.statusCode).toBe(200);
      expect(put.json<GetConfigResponse>().providers.entries.custom?.baseUrl).toBe(
        "http://127.0.0.1:11434/v1",
      );

      const modelsRaw = await readFile(paths.piModelsPath, "utf8");
      const modelsJson = JSON.parse(modelsRaw) as {
        providers?: Record<string, { baseUrl?: string; models?: string[] }>;
      };
      expect(modelsJson.providers?.custom).toMatchObject({
        baseUrl: "http://127.0.0.1:11434/v1",
        models: ["local-model"],
      });
    } finally {
      await app.close();
    }
  });

  it("PUT /config remap of custom official OpenAI URL then PUT /credentials/custom stores the key under openai", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    const { app, paths } = await freshApp();
    const secret = "sk-remapped-custom-openai-key";
    try {
      const next = defaultAppConfig();
      next.providers.default = "custom";
      next.providers.entries = {
        custom: {
          type: "openai_compatible",
          baseUrl: "https://api.openai.com/v1",
          apiKeyEnv: "OPENAI_API_KEY",
          models: ["gpt-4.1"],
        },
      };
      next.agents.default.model = "custom/gpt-4.1";

      const putConfig = await app.inject({
        method: "PUT",
        url: "/config",
        payload: next,
      });
      expect(putConfig.statusCode).toBe(200);
      expect(
        putConfig.json<GetConfigResponse>().providers.default,
      ).toBe("openai");
      expect(
        putConfig.json<GetConfigResponse>().providers.entries.openai,
      ).toBeDefined();
      expect(
        putConfig.json<GetConfigResponse>().providers.entries.custom,
      ).toBeUndefined();

      const putCredential = await app.inject({
        method: "PUT",
        url: "/credentials/custom",
        payload: { value: secret },
      });
      expect(putCredential.statusCode).toBe(200);
      expect(JSON.stringify(putCredential.json())).not.toContain(secret);

      const gotOpenai = await app.inject({
        method: "GET",
        url: "/credentials/openai",
      });
      expect(gotOpenai.statusCode).toBe(200);
      const openaiInfo = gotOpenai.json<CredentialInfo & { set?: boolean }>();
      expect(openaiInfo.ref).toBe("openai");
      expect(
        openaiInfo.set === true || openaiInfo.configured === true,
      ).toBe(true);
      expect(JSON.stringify(gotOpenai.json())).not.toContain(secret);

      const authRaw = await readFile(paths.piAuthPath, "utf8");
      const authJson = JSON.parse(authRaw) as Record<
        string,
        { type?: string; key?: string }
      >;
      expect(authJson.openai).toEqual({ type: "api_key", key: secret });
      expect(authJson.custom).toBeUndefined();

      const listed = await app.inject({ method: "GET", url: "/credentials" });
      expect(JSON.stringify(listed.json())).not.toContain(secret);
    } finally {
      await app.close();
    }
  });

  it("PUT /credentials/custom keeps a non-default OpenAI-compatible provider id", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    const { app, paths } = await freshApp();
    const secret = "sk-custom-local-key";
    try {
      const next = defaultAppConfig();
      next.providers.default = "custom";
      next.providers.entries = {
        custom: {
          type: "openai_compatible",
          baseUrl: "http://127.0.0.1:11434/v1",
          apiKeyEnv: "OPENAI_API_KEY",
          models: ["local-model"],
        },
      };
      next.agents.default.model = "custom/local-model";

      const putConfig = await app.inject({
        method: "PUT",
        url: "/config",
        payload: next,
      });
      expect(putConfig.statusCode).toBe(200);
      expect(
        putConfig.json<GetConfigResponse>().providers.entries.custom?.baseUrl,
      ).toBe("http://127.0.0.1:11434/v1");

      const putCredential = await app.inject({
        method: "PUT",
        url: "/credentials/custom",
        payload: { value: secret },
      });
      expect(putCredential.statusCode).toBe(200);
      expect(putCredential.json<CredentialInfo>().ref).toBe("custom");
      expect(JSON.stringify(putCredential.json())).not.toContain(secret);

      const gotCustom = await app.inject({
        method: "GET",
        url: "/credentials/custom",
      });
      expect(gotCustom.json<CredentialInfo>().configured).toBe(true);

      const authRaw = await readFile(paths.piAuthPath, "utf8");
      const authJson = JSON.parse(authRaw) as Record<
        string,
        { type?: string; key?: string }
      >;
      expect(authJson.custom).toEqual({ type: "api_key", key: secret });
      expect(authJson.openai).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it("GET /credentials/deepseek is configured from DEEPSEEK_API_KEY and models.json stores apiKeyEnv", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    const previousDeepseek = process.env.DEEPSEEK_API_KEY;
    process.env.DEEPSEEK_API_KEY = "sk-deepseek-env-only";
    process.env.OPENAI_API_KEY = "sk-openai-must-not-count";

    const { app, paths } = await freshApp();
    try {
      const next = defaultAppConfig();
      next.providers.default = "deepseek";
      next.providers.entries = {
        deepseek: {
          type: "openai_compatible",
          baseUrl: "https://api.deepseek.com/v1",
          apiKeyEnv: "DEEPSEEK_API_KEY",
          models: ["deepseek-chat"],
        },
      };
      next.agents.default.model = "deepseek/deepseek-chat";

      const putConfig = await app.inject({
        method: "PUT",
        url: "/config",
        payload: next,
      });
      expect(putConfig.statusCode).toBe(200);

      const modelsRaw = await readFile(paths.piModelsPath, "utf8");
      const modelsJson = JSON.parse(modelsRaw) as {
        providers?: Record<string, { apiKeyEnv?: string }>;
      };
      expect(modelsJson.providers?.deepseek?.apiKeyEnv).toBe("DEEPSEEK_API_KEY");

      const got = await app.inject({
        method: "GET",
        url: "/credentials/deepseek",
      });
      expect(got.statusCode).toBe(200);
      expect(got.json<CredentialInfo>()).toMatchObject({
        ref: "deepseek",
        configured: true,
        source: "env",
      });
      expect(JSON.stringify(got.json())).not.toContain("sk-deepseek-env-only");
      expect(JSON.stringify(got.json())).not.toContain("sk-openai-must-not-count");
    } finally {
      await app.close();
      if (previousDeepseek === undefined) {
        delete process.env.DEEPSEEK_API_KEY;
      } else {
        process.env.DEEPSEEK_API_KEY = previousDeepseek;
      }
    }
  });

  it("GET /credentials/openai is configured from OPENAI_API_KEY when apiKeyEnv is WORK_OPENAI_KEY", async () => {
    delete process.env.WORK_OPENAI_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.OPENAI_API_KEY = "sk-openai-status-fallback";

    const { app } = await freshApp();
    try {
      const next = defaultAppConfig();
      next.providers.entries.openai = {
        type: "openai_compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKeyEnv: "WORK_OPENAI_KEY",
        models: ["gpt-4.1"],
      };

      const putConfig = await app.inject({
        method: "PUT",
        url: "/config",
        payload: next,
      });
      expect(putConfig.statusCode).toBe(200);

      const got = await app.inject({
        method: "GET",
        url: "/credentials/openai",
      });
      expect(got.statusCode).toBe(200);
      expect(got.json<CredentialInfo>()).toMatchObject({
        ref: "openai",
        configured: true,
        source: "env",
      });
      expect(JSON.stringify(got.json())).not.toContain("sk-openai-status-fallback");
    } finally {
      await app.close();
    }
  });

  it("GET /credentials/openai is configured from WORK_OPENAI_KEY when that is the only key", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.WORK_OPENAI_KEY = "sk-work-openai-status";

    const { app } = await freshApp();
    try {
      const next = defaultAppConfig();
      next.providers.entries.openai = {
        type: "openai_compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKeyEnv: "WORK_OPENAI_KEY",
        models: ["gpt-4.1"],
      };

      const putConfig = await app.inject({
        method: "PUT",
        url: "/config",
        payload: next,
      });
      expect(putConfig.statusCode).toBe(200);

      const got = await app.inject({
        method: "GET",
        url: "/credentials/openai",
      });
      expect(got.statusCode).toBe(200);
      expect(got.json<CredentialInfo>()).toMatchObject({
        ref: "openai",
        configured: true,
        source: "env",
      });
      expect(JSON.stringify(got.json())).not.toContain("sk-work-openai-status");
    } finally {
      await app.close();
    }
  });
});
