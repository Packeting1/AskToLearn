/** 文件阅读器：判断文件类型、给文件一个稳定的锚点 id、把框选的一块裁成图片。 */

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

/**
 * 同一个文件（同名同大小）得到同一个 id，重开文件还能找回之前从它开的子会话。
 * 前缀和画板的 `board:` 区分开，正文里都不会出现气泡。
 */
export function fileAnchorId(name: string, size: number): string {
  return `file:${name}:${size}`;
}

/** 框选的范围，单位是元素显示出来的 CSS 像素，相对元素左上角。 */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MAX_CROP_EDGE = 1200;

/** 把 canvas 或 img 上框选的那一块裁成 PNG，交给输入框当图片发。 */
export async function cropElement(
  element: HTMLCanvasElement | HTMLImageElement,
  rect: CropRect,
): Promise<File | undefined> {
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return undefined;
  const sourceWidth = element instanceof HTMLCanvasElement ? element.width : element.naturalWidth;
  const sourceHeight = element instanceof HTMLCanvasElement ? element.height : element.naturalHeight;
  // 图片还没解码完时是 0，算出来的比例也是 0，只会裁出 1 像素。
  if (sourceWidth === 0 || sourceHeight === 0) return undefined;
  const scaleX = sourceWidth / box.width;
  const scaleY = sourceHeight / box.height;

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
    element,
    Math.round(rect.x * scaleX),
    Math.round(rect.y * scaleY),
    cropWidth,
    cropHeight,
    0,
    0,
    canvas.width,
    canvas.height,
  );

  const blob = await new Promise<Blob | undefined>((resolve) =>
    canvas.toBlob((result) => resolve(result ?? undefined), "image/png"),
  );
  if (!blob) return undefined;
  return new File([blob], "文件选区.png", { type: "image/png" });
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

/** 一次最多渲染多少页 PDF：太长的文档先看前面这些，免得卡住整个窗口。 */
export const MAX_PDF_PAGES = 60;
