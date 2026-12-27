import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type CredentialStore,
} from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import { completeText } from "./complete-text.js";
import { createAppModels } from "./create-models.js";
import type { ModelsFile } from "./models-file.js";

function memoryCredentials(
  keys: Record<string, string> = {},
): CredentialStore {
  const data = new Map(
    Object.entries(keys).map(([id, key]) => [
      id,
      { type: "api_key" as const, key },
    ]),
  );
  return {
    async read(providerId) {
      return data.get(providerId);
    },
    async list() {
      return [...data.entries()].map(([providerId, credential]) => ({
        providerId,
        type: credential.type,
      }));
    },
    async modify(providerId, fn) {
      const next = await fn(data.get(providerId));
      if (next !== undefined) {
        data.set(providerId, next as { type: "api_key"; key: string });
      }
      return next;
    },
    async delete(providerId) {
      data.delete(providerId);
    },
  };
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
}

function headerValue(
  headers: HeadersInit | undefined,
  name: string,
): string | undefined {
  if (!headers) {
    return undefined;
  }
  if (headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  if (Array.isArray(headers)) {
    const found = headers.find(
      ([key]) => key.toLowerCase() === name.toLowerCase(),
    );
    return found?.[1];
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find(
    (entry) => entry.toLowerCase() === name.toLowerCase(),
  );
  return key ? record[key] : undefined;
}

async function requestBodyText(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<string> {
  if (typeof init?.body === "string") {
    return init.body;
  }
  if (init?.body instanceof Uint8Array) {
    return Buffer.from(init.body).toString("utf8");
  }
  if (typeof Request !== "undefined" && input instanceof Request) {
    return input.clone().text();
  }
  return "";
}

function captureFetch(): {
  urls: string[];
  authorizations: string[];
  bodies: string[];
  fetch: typeof fetch;
} {
  const urls: string[] = [];
  const authorizations: string[] = [];
  const bodies: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    urls.push(requestUrl(input));
    const fromInit = headerValue(init?.headers, "authorization");
    const fromRequest =
      typeof Request !== "undefined" && input instanceof Request
        ? (input.headers.get("authorization") ?? undefined)
        : undefined;
    const authorization = fromInit ?? fromRequest;
    if (authorization) {
      authorizations.push(authorization);
    }
    bodies.push(await requestBodyText(input, init));
    return new Response(JSON.stringify({ error: { message: "intercepted" } }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  };
  return { urls, authorizations, bodies, fetch: fetchImpl };
}

async function completeIgnoringErrors(
  models: ReturnType<typeof createAppModels>,
  provider: string,
  id: string,
  fetchImpl: typeof fetch,
  options?: { apiKey?: string },
): Promise<void> {
  const model = models.getModel(provider, id);
  expect(model).toBeDefined();
  try {
    await models.completeSimple(
      model!,
      {
        messages: [
          { role: "user", content: "ping", timestamp: Date.now() },
        ],
      },
      {
        fetch: fetchImpl,
        ...(options?.apiKey !== undefined
          ? { apiKey: options.apiKey }
          : { apiKey: "sk-test-not-real" }),
      },
    );
  } catch {
    // Intercepted HTTP is enough; we only assert the request URL.
  }
}

async function completeWithRuntimeAuth(
  models: ReturnType<typeof createAppModels>,
  provider: string,
  id: string,
  fetchImpl: typeof fetch,
): Promise<void> {
  const model = models.getModel(provider, id);
  expect(model).toBeDefined();
  try {
    await models.completeSimple(
      model!,
      {
        messages: [
          { role: "user", content: "ping", timestamp: Date.now() },
        ],
      },
      { fetch: fetchImpl },
    );
  } catch {
    // Intercepted HTTP is enough; we assert the Authorization header.
  }
}

describe("completeText", () => {
  it("returns assistant text from a scripted faux provider", async () => {
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);

    const fauxModel = faux.getModel();
    faux.setResponses([fauxAssistantMessage("distilled")]);

    const text = await completeText({
      models,
      modelRef: `${fauxModel.provider}/${fauxModel.id}`,
      system: "You are a memory distiller.",
      user: "Summarize the session.",
    });

    expect(text).toBe("distilled");
  });
});

describe("createAppModels", () => {
  const envSnapshot = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    WORK_OPENAI_KEY: process.env.WORK_OPENAI_KEY,
  };

  afterEach(() => {
    for (const [name, value] of Object.entries(envSnapshot)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  it("resolves desktop Anthropic preset models and posts to /v1/messages", async () => {
    const modelsFile: ModelsFile = {
      providers: {
        anthropic: {
          type: "anthropic",
          baseUrl: "https://api.anthropic.com/v1",
          models: ["claude-sonnet-4-5", "claude-3-5-haiku-latest"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials({ anthropic: "sk-ant-test" }),
      modelsFile,
    });

    expect(models.getModel("anthropic", "claude-sonnet-4-5")).toBeDefined();
    expect(models.getModel("anthropic", "claude-3-5-haiku-latest")).toBeDefined();

    const captured = captureFetch();
    await completeIgnoringErrors(
      models,
      "anthropic",
      "claude-sonnet-4-5",
      captured.fetch,
    );

    expect(captured.urls.length).toBeGreaterThan(0);
    expect(captured.urls.some((url) => url.includes("/v1/v1/"))).toBe(false);
    expect(
      captured.urls.some((url) =>
        url.startsWith("https://api.anthropic.com/v1/messages"),
      ),
    ).toBe(true);
  });

  it("resolves official OpenAI model ids missing from the builtin catalog", async () => {
    const modelsFile: ModelsFile = {
      providers: {
        openai: {
          type: "openai_compatible",
          baseUrl: "https://api.openai.com/v1",
          models: ["gpt-4.1", "o4-mini"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials({ openai: "sk-openai-test" }),
      modelsFile,
    });

    expect(models.getModel("openai", "gpt-4.1")).toBeDefined();
    expect(models.getModel("openai", "o4-mini")).toBeDefined();

    const captured = captureFetch();
    await completeIgnoringErrors(models, "openai", "gpt-4.1", captured.fetch);

    expect(captured.urls.length).toBeGreaterThan(0);
    expect(
      captured.urls.some((url) => url.startsWith("https://api.openai.com/")),
    ).toBe(true);
  });

  it("resolves custom OpenAI-compatible models against the configured baseUrl", async () => {
    const modelsFile: ModelsFile = {
      providers: {
        custom: {
          type: "openai_compatible",
          baseUrl: "http://127.0.0.1:11434/v1",
          models: ["local-model"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials({ custom: "sk-local-test" }),
      modelsFile,
    });

    expect(models.getModel("custom", "local-model")).toBeDefined();

    const captured = captureFetch();
    await completeIgnoringErrors(
      models,
      "custom",
      "local-model",
      captured.fetch,
    );

    expect(captured.urls.length).toBeGreaterThan(0);
    expect(
      captured.urls.some((url) =>
        url.startsWith("http://127.0.0.1:11434/v1/"),
      ),
    ).toBe(true);
  });

  it("registers custom models as reasoning and image capable by default", () => {
    const models = createAppModels({
      credentials: memoryCredentials({ custom: "sk-local-test" }),
      modelsFile: {
        providers: {
          custom: {
            type: "openai_compatible",
            baseUrl: "http://127.0.0.1:11434/v1",
            models: ["local-model"],
          },
        },
      },
    });
    const model = models.getModel("custom", "local-model");
    expect(model?.reasoning).toBe(true);
    expect(model?.input).toEqual(["text", "image"]);
  });

  it("custom provider with apiKeyEnv DEEPSEEK_API_KEY does not send OPENAI_API_KEY", async () => {
    process.env.OPENAI_API_KEY = "sk-openai-must-not-leak";
    process.env.DEEPSEEK_API_KEY = "sk-deepseek-own-key";
    delete process.env.ANTHROPIC_API_KEY;

    const modelsFile: ModelsFile = {
      providers: {
        deepseek: {
          type: "openai_compatible",
          baseUrl: "https://api.deepseek.com/v1",
          apiKeyEnv: "DEEPSEEK_API_KEY",
          models: ["deepseek-chat"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials(),
      modelsFile,
    });

    const captured = captureFetch();
    await completeWithRuntimeAuth(
      models,
      "deepseek",
      "deepseek-chat",
      captured.fetch,
    );

    expect(captured.authorizations.length).toBeGreaterThan(0);
    expect(
      captured.authorizations.some((value) =>
        value.includes("sk-openai-must-not-leak"),
      ),
    ).toBe(false);
    expect(
      captured.authorizations.some((value) =>
        value.includes("sk-deepseek-own-key"),
      ),
    ).toBe(true);
    expect(
      captured.urls.some((url) => url.includes("api.deepseek.com")),
    ).toBe(true);
  });

  it("extra official OpenAI ids register reasoning and image without unsafe max tokens", async () => {
    const modelsFile: ModelsFile = {
      providers: {
        openai: {
          type: "openai_compatible",
          baseUrl: "https://api.openai.com/v1",
          models: ["o4-mini"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials({ openai: "sk-openai-test" }),
      modelsFile,
    });

    const extraOfficial = models.getModel("openai", "o4-mini");
    expect(extraOfficial?.reasoning).toBe(true);
    expect(extraOfficial?.input).toContain("image");

    const captured = captureFetch();
    await completeIgnoringErrors(models, "openai", "o4-mini", captured.fetch);

    expect(captured.bodies.length).toBeGreaterThan(0);
    const bodies = captured.bodies.map((raw) => {
      try {
        return JSON.parse(raw) as {
          max_output_tokens?: number;
          max_tokens?: number;
        };
      } catch {
        return {};
      }
    });
    expect(
      bodies.some(
        (body) =>
          body.max_output_tokens === 128000 || body.max_tokens === 128000,
      ),
    ).toBe(false);
  });

  it("desktop Anthropic preset extra id stays within an 8192 output limit", async () => {
    const modelsFile: ModelsFile = {
      providers: {
        anthropic: {
          type: "anthropic",
          baseUrl: "https://api.anthropic.com/v1",
          models: ["claude-3-5-haiku-latest"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials({ anthropic: "sk-ant-test" }),
      modelsFile,
    });

    expect(models.getModel("anthropic", "claude-3-5-haiku-latest")).toBeDefined();

    const captured = captureFetch();
    await completeIgnoringErrors(
      models,
      "anthropic",
      "claude-3-5-haiku-latest",
      captured.fetch,
    );

    expect(captured.bodies.length).toBeGreaterThan(0);
    const maxTokens = captured.bodies.flatMap((raw) => {
      try {
        const body = JSON.parse(raw) as { max_tokens?: number };
        return typeof body.max_tokens === "number" ? [body.max_tokens] : [];
      } catch {
        return [];
      }
    });
    expect(maxTokens.length).toBeGreaterThan(0);
    expect(maxTokens.every((value) => value <= 8192)).toBe(true);
  });

  it("official openai with apiKeyEnv WORK_OPENAI_KEY authenticates from WORK_OPENAI_KEY", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.WORK_OPENAI_KEY = "sk-work-openai-runtime";

    const modelsFile: ModelsFile = {
      providers: {
        openai: {
          type: "openai_compatible",
          baseUrl: "https://api.openai.com/v1",
          apiKeyEnv: "WORK_OPENAI_KEY",
          models: ["gpt-4.1"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials(),
      modelsFile,
    });

    const captured = captureFetch();
    await completeWithRuntimeAuth(models, "openai", "gpt-4.1", captured.fetch);

    expect(captured.authorizations.length).toBeGreaterThan(0);
    expect(
      captured.authorizations.some((value) =>
        value.includes("sk-work-openai-runtime"),
      ),
    ).toBe(true);
  });

  it("official openai with apiKeyEnv WORK_OPENAI_KEY falls back to OPENAI_API_KEY", async () => {
    delete process.env.WORK_OPENAI_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.OPENAI_API_KEY = "sk-openai-standard-fallback";

    const modelsFile: ModelsFile = {
      providers: {
        openai: {
          type: "openai_compatible",
          baseUrl: "https://api.openai.com/v1",
          apiKeyEnv: "WORK_OPENAI_KEY",
          models: ["gpt-4.1"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials(),
      modelsFile,
    });

    const captured = captureFetch();
    await completeWithRuntimeAuth(models, "openai", "gpt-4.1", captured.fetch);

    expect(captured.authorizations.length).toBeGreaterThan(0);
    expect(
      captured.authorizations.some((value) =>
        value.includes("sk-openai-standard-fallback"),
      ),
    ).toBe(true);
  });

  it("openai at a custom baseUrl without apiKeyEnv does not send ANTHROPIC_API_KEY", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.WORK_OPENAI_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-anthropic-must-not-leak";

    const modelsFile: ModelsFile = {
      providers: {
        openai: {
          type: "openai_compatible",
          baseUrl: "https://gateway.example.invalid/v1",
          models: ["local-model"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials(),
      modelsFile,
    });

    const captured = captureFetch();
    await completeWithRuntimeAuth(
      models,
      "openai",
      "local-model",
      captured.fetch,
    );

    expect(
      captured.authorizations.some((value) =>
        value.includes("sk-anthropic-must-not-leak"),
      ),
    ).toBe(false);
  });

  it("custom provider model request stays within an 8192 output limit", async () => {
    const modelsFile: ModelsFile = {
      providers: {
        custom: {
          type: "openai_compatible",
          baseUrl: "http://127.0.0.1:11434/v1",
          apiKeyEnv: "OPENAI_API_KEY",
          models: ["local-model"],
        },
      },
    };
    const models = createAppModels({
      credentials: memoryCredentials({ custom: "sk-local-test" }),
      modelsFile,
    });

    const captured = captureFetch();
    await completeIgnoringErrors(
      models,
      "custom",
      "local-model",
      captured.fetch,
    );

    expect(captured.bodies.length).toBeGreaterThan(0);
    const maxTokens = captured.bodies.flatMap((raw) => {
      try {
        const body = JSON.parse(raw) as {
          max_tokens?: number;
          max_completion_tokens?: number;
          max_output_tokens?: number;
        };
        return [
          body.max_tokens,
          body.max_completion_tokens,
          body.max_output_tokens,
        ].filter((value): value is number => typeof value === "number");
      } catch {
        return [];
      }
    });
    expect(maxTokens.length).toBeGreaterThan(0);
    expect(maxTokens.every((value) => value <= 8192)).toBe(true);
  });
});
