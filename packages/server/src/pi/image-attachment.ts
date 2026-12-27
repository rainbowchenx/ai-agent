import type { ImageAttachment } from "@agent2026/shared";

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_IMAGES = 4;
const MAX_BYTES = 4 * 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function assertImageAttachments(
  images: ImageAttachment[] | undefined,
): ImageAttachment[] {
  if (!images || images.length === 0) {
    return [];
  }
  if (images.length > MAX_IMAGES) {
    throw new Error("每次最多附带 4 张图片");
  }
  for (const image of images) {
    if (!ALLOWED.has(image.mimeType)) {
      throw new Error("图片仅支持 jpeg、png、webp、gif");
    }
    const normalized = image.data.replace(/\s/g, "");
    if (!normalized || !BASE64.test(normalized)) {
      throw new Error("图片内容不是合法 base64");
    }
    const bytes = Buffer.from(normalized, "base64");
    if (bytes.length === 0) {
      throw new Error("图片内容不是合法 base64");
    }
    if (bytes.length > MAX_BYTES) {
      throw new Error("单张图片不能超过 4MB");
    }
  }
  return images;
}

export function assertRunnablePayload(
  content: string,
  images?: ImageAttachment[],
): ImageAttachment[] {
  const checked = assertImageAttachments(images);
  if (!content.trim() && checked.length === 0) {
    throw new Error("消息不能为空");
  }
  return checked;
}

export function toPiUserMessage(content: string, images?: ImageAttachment[]) {
  const checked = assertRunnablePayload(content, images);
  if (checked.length === 0) {
    return { role: "user" as const, content, timestamp: Date.now() };
  }
  return {
    role: "user" as const,
    content: [
      ...(content ? [{ type: "text" as const, text: content }] : []),
      ...checked.map((image) => ({
        type: "image" as const,
        data: image.data,
        mimeType: image.mimeType,
      })),
    ],
    timestamp: Date.now(),
  };
}