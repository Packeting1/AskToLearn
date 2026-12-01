import type { FileUIPart } from "ai";

export const MAX_IMAGES = 4;
const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.9;

export function fitWithin(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("无法读取图片"));
    reader.readAsDataURL(blob);
  });
}

/** 不带 data: 前缀的 base64，客户端工具的结果里用。 */
export async function toBase64(blob: Blob): Promise<string> {
  return (await readAsDataUrl(blob)).split(",")[1] ?? "";
}

/**
 * 统一缩小并转成 JPEG：手机照片动辄几 MB，而且图片会随每一轮对话的历史重复发送。
 * 透明背景先铺白，否则转 JPEG 后会变黑。
 */
export async function prepareImage(file: File): Promise<FileUIPart> {
  if (!file.type.startsWith("image/")) throw new Error("只能添加图片文件");

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("无法读取这张图片，请换成 JPEG 或 PNG");
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_EDGE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法处理图片");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY),
    );
    if (!blob) throw new Error("无法处理图片");

    const baseName = file.name.replace(/\.[^.]+$/, "") || "图片";
    return {
      type: "file",
      mediaType: "image/jpeg",
      filename: `${baseName}.jpg`,
      url: await readAsDataUrl(blob),
    };
  } finally {
    bitmap.close();
  }
}
