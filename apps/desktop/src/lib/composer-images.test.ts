import { describe, expect, it } from "vitest";
import { validateComposerImages } from "./composer-images.js";

describe("validateComposerImages", () => {
  it("rejects a fifth image", () => {
    const image = {
      mimeType: "image/png" as const,
      data: "abc",
      name: "a.png",
      size: 12,
    };
    expect(
      validateComposerImages([image, image, image, image, image]),
    ).toMatch(/4/);
  });
});
