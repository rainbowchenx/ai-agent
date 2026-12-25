import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type CredentialStore,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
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

function captureFetch(): {
  urls: string[];
  fetch: typeof fetch;
} {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    urls.push(requestUrl(input));
    return new Response(JSON.stringify({ error: { message: "intercepted" } }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  };
  return { urls, fetch: fetchImpl };
}

async function completeIgnoringErrors(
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
      { fetch: fetchImpl, apiKey: "sk-test-not-real" },
    );
  } catch {
    // Intercepted HTTP is enough; we only assert the request URL.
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
});
