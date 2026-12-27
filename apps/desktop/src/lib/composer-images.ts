import type { ImageAttachment } from "@agent2026/shared";

export type ComposerImage = ImageAttachment & {
  name: string;
  size: number;
};

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_IMAGES = 4;
const MAX_BYTES = 4 * 1024 * 1024;

export function validateComposerImages(
  images: Array<{ mimeType: string; size: number }>,
): string | null {
  if (images.length > MAX_IMAGES) {
    return "每次最多附带 4 张图片";
  }
  for (const image of images) {
    if (!ALLOWED.has(image.mimeType)) {
      return "图片仅支持 jpeg、png、webp、gif";
    }
    if (image.size > MAX_BYTES) {
      return "单张图片不能超过 4MB";
    }
  }
  return null;
}

export async function fileToAttachment(file: File): Promise<ComposerImage> {
  const mimeType = file.type as ImageAttachment["mimeType"];
  const error = validateComposerImages([{ mimeType, size: file.size }]);
  if (error) {
    throw new Error(error);
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return {
    mimeType,
    data: btoa(binary),
    name: file.name,
    size: file.size,
  };
}
