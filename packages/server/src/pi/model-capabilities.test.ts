import { describe, expect, it } from "vitest";
import { defaultAppConfig } from "@agent2026/shared";
import { createFauxAppModels } from "./test-runtime.js";
import {
  listModelCapabilities,
  modelSupportsThinkingLevel,
  projectModelCapability,
} from "./model-capabilities.js";

describe("model capabilities", () => {
  it("projects faux model reasoning, image input, thinking levels, and context window", () => {
    const { models } = createFauxAppModels({
      reasoning: false,
      contextWindow: 80,
    });
    const model = models.getModel("openai", "gpt-4.1");
    expect(model).toBeDefined();
    expect(projectModelCapability("openai/gpt-4.1", model!)).toEqual({
      ref: "openai/gpt-4.1",
      reasoning: false,
      input: ["text", "image"],
      thinkingLevels: ["off"],
      contextWindow: 80,
    });
    expect(modelSupportsThinkingLevel(model!, "off")).toBe(true);
    expect(modelSupportsThinkingLevel(model!, "low")).toBe(false);
  });

  it("lists capabilities for models named in config", () => {
    const { models } = createFauxAppModels({ reasoning: true });
    expect(
      listModelCapabilities({
        config: defaultAppConfig(),
        models,
      }),
    ).toEqual([
      {
        ref: "openai/gpt-4.1",
        reasoning: true,
        input: ["text", "image"],
        thinkingLevels: [
          "off",
          "minimal",
          "low",
          "medium",
          "high",
        ],
        contextWindow: 128000,
      },
    ]);
  });
});
