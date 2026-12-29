import { describe, expect, it } from "vitest";
import {
  findModelCapability,
  formatContextWindow,
  modelSupportsImages,
} from "./model-capability";

const capability = {
  ref: "openai/gpt-4.1",
  reasoning: false,
  input: ["text"] as Array<"text" | "image">,
  thinkingLevels: ["off"] as Array<"off">,
  contextWindow: 128000,
};

describe("model capability helpers", () => {
  it("finds the current model and treats missing capability as image-capable", () => {
    expect(findModelCapability([capability], "openai/gpt-4.1")).toEqual(
      capability,
    );
    expect(modelSupportsImages(undefined)).toBe(true);
    expect(modelSupportsImages(capability)).toBe(false);
  });

  it("formats context windows in thousands when even", () => {
    expect(formatContextWindow(128000)).toBe("128k");
    expect(formatContextWindow(80)).toBe("80");
  });
});
