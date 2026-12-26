import { describe, expect, it } from "vitest";
import {
  extraProviderIds,
  providerFormat,
  resolveProviderId,
} from "./provider-id.js";

describe("resolveProviderId", () => {
  it("keeps a configured non-preset provider id", () => {
    expect(
      resolveProviderId({
        providers: {
          default: "deepseek",
          entries: {
            deepseek: {
              type: "openai_compatible",
              baseUrl: "https://api.deepseek.com/v1",
              apiKeyEnv: "OPENAI_API_KEY",
              models: ["deepseek-chat"],
            },
          },
        },
      }),
    ).toBe("deepseek");
  });

  it("falls back to openai when the default provider is missing", () => {
    expect(
      resolveProviderId({
        providers: { default: "", entries: {} },
      }),
    ).toBe("openai");
  });

  it("lists configured provider ids that are not presets", () => {
    expect(
      extraProviderIds({
        providers: {
          default: "deepseek",
          entries: {
            openai: {
              type: "openai_compatible",
              baseUrl: "https://api.openai.com/v1",
              apiKeyEnv: "OPENAI_API_KEY",
            },
            deepseek: {
              type: "openai_compatible",
              baseUrl: "https://api.deepseek.com/v1",
              apiKeyEnv: "OPENAI_API_KEY",
              models: ["deepseek-chat"],
            },
          },
        },
      }),
    ).toEqual(["deepseek"]);
  });

  it("keeps anthropic format for a configured anthropic provider id", () => {
    expect(
      providerFormat(
        {
          providers: {
            default: "claude",
            entries: {
              claude: {
                type: "anthropic",
                baseUrl: "https://api.anthropic.com/v1",
                apiKeyEnv: "ANTHROPIC_API_KEY",
              },
            },
          },
        },
        "claude",
      ),
    ).toBe("anthropic");
  });
});
