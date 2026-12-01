/** 文件阅读器：判断文件类型、给文件一个稳定的锚点 id、把框选的一块裁成图片。 */

import type { PDFPageProxy } from "pdfjs-dist";

export type FileKind = "pdf" | "word" | "image" | "other";

const WORD_EXTENSIONS = new Set(["doc", "docx"]);
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif"]);

function extension(name: string): string {
  const index = name.lastIndexOf(".");
  return index < 0 ? "" : name.slice(index + 1).toLowerCase();
}

export function fileKind(name: string): FileKind {
  const ext = extension(name);
  if (ext === "pdf") return "pdf";
  if (WORD_EXTENSIONS.has(ext)) return "word";
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  return "other";
}

/** 框选的范围，单位是元素显示出来的 CSS 像素，相对元素左上角。 */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MAX_CROP_EDGE = 1200;
/** PDF 的框选重新按显示尺寸的这个倍数渲染，小块里的小字也看得清。 */
const PDF_CROP_ZOOM = 3;

async function canvasToFile(canvas: HTMLCanvasElement): Promise<File | undefined> {
  const blob = await new Promise<Blob | undefined>((resolve) =>
    canvas.toBlob((result) => resolve(result ?? undefined), "image/png"),
  );
  return blob && new File([blob], "文件选区.png", { type: "image/png" });
}

/** 把图片上框选的那一块按原图分辨率裁成 PNG，交给输入框当图片发。 */
export async function cropImage(
  image: HTMLImageElement,
  rect: CropRect,
): Promise<File | undefined> {
  const box = image.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return undefined;
  // 图片还没解码完时是 0，算出来的比例也是 0，只会裁出 1 像素。
  if (image.naturalWidth === 0 || image.naturalHeight === 0) return undefined;
  const scaleX = image.naturalWidth / box.width;
  const scaleY = image.naturalHeight / box.height;

  const cropWidth = Math.max(1, Math.round(rect.width * scaleX));
  const cropHeight = Math.max(1, Math.round(rect.height * scaleY));
  // 裁得太大反而没必要：模型看的是内容，不是分辨率。
  const shrink = Math.min(1, MAX_CROP_EDGE / Math.max(cropWidth, cropHeight));

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(cropWidth * shrink));
  canvas.height = Math.max(1, Math.round(cropHeight * shrink));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(
    image,
    Math.round(rect.x * scaleX),
    Math.round(rect.y * scaleY),
    cropWidth,
    cropHeight,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return canvasToFile(canvas);
}

/** 框选块相对显示尺寸的放大倍数：越大的块越小，保证长边不超过 MAX_CROP_EDGE。 */
export function pdfCropZoom(rect: CropRect): number {
  return Math.min(PDF_CROP_ZOOM, MAX_CROP_EDGE / Math.max(rect.width, rect.height));
}

/**
 * 重新渲染 PDF 页上框选的那一块，而不是裁显示用的 canvas：
 * 显示用的分辨率不够高，而且滚出可见区域的页已经释放了 canvas。
 * `scale` 是这一页显示时的缩放，`rect` 是相对这一页左上角的显示像素。
 */
export async function cropPdfPage(
  page: PDFPageProxy,
  scale: number,
  rect: CropRect,
): Promise<File | undefined> {
  const zoom = pdfCropZoom(rect);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.width * zoom));
  canvas.height = Math.max(1, Math.round(rect.height * zoom));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  // 整页按放大后的尺寸平移，让框的左上角落在 canvas 原点，canvas 之外的部分自然被裁掉。
  const viewport = page.getViewport({
    scale: scale * zoom,
    offsetX: -rect.x * zoom,
    offsetY: -rect.y * zoom,
  });
  try {
    await page.render({ canvas, canvasContext: context, viewport }).promise;
  } catch {
    return undefined;
  }
  return canvasToFile(canvas);
}

/**
 * mammoth 不会过滤超链接的地址，`javascript:` 之类的链接点一下就会在应用页面里执行；
 * 只留 http(s)、mailto 和页内链接。
 */
export function stripUnsafeLinks(html: string): string {
  return html.replace(/ href="([^"]*)"/g, (match, url: string) =>
    /^(https?:|mailto:|#)/i.test(url) ? match : "",
  );
}
