import { describe, expect, it } from "vitest";
import {
  assertImageAttachments,
  assertRunnablePayload,
  toPiUserMessage,
} from "./image-attachment.js";

const png = {
  mimeType: "image/png" as const,
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
};

describe("image attachments", () => {
  it("accepts a small png and builds a multimodal user message", () => {
    expect(assertImageAttachments([png])).toEqual([png]);
    expect(toPiUserMessage("看图", [png]).content).toEqual([
      { type: "text", text: "看图" },
      { type: "image", data: png.data, mimeType: "image/png" },
    ]);
  });

  it("allows image-only payloads and rejects empty payloads", () => {
    expect(assertRunnablePayload("", [png])).toEqual([png]);
    expect(() => assertRunnablePayload("   ", [])).toThrow(/空/);
  });

  it("rejects more than 4 images", () => {
    expect(() => assertImageAttachments([png, png, png, png, png])).toThrow(/4/);
  });

  it("rejects unsupported mime types", () => {
    expect(() =>
      assertImageAttachments([
        { mimeType: "image/svg+xml" as "image/png", data: png.data },
      ]),
    ).toThrow(/jpeg|png|webp|gif/);
  });

  it("rejects images larger than 4MB after decode", () => {
    const data = Buffer.alloc(4 * 1024 * 1024 + 1, 1).toString("base64");
    expect(() =>
      assertImageAttachments([{ mimeType: "image/png", data }]),
    ).toThrow(/4MB/);
  });
});