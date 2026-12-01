/**
 * pdf.js 按需加载：一个 PDF 都没打开时没必要把渲染器打进首屏。
 * worker 用 Vite 的 `?url` 拿到打包后的地址，桌面端和浏览器里都能起独立的 worker 线程。
 */

export type PdfModule = typeof import("pdfjs-dist");

let loading: Promise<PdfModule> | undefined;

export function loadPdfjs(): Promise<PdfModule> {
  loading ??= (async () => {
    const module = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    module.GlobalWorkerOptions.workerSrc = worker.default;
    return module;
  })().catch((error: unknown) => {
    loading = undefined; // 失败（比如断网时懒加载不到分块）不缓存，下次打开还能再试
    throw error;
  });
  return loading;
}

/**
 * CMap 和替代字体随应用一起打包（见 vite 插件 pdfjsData），用到才取：
 * 没有它们，用 STSong-Light 这类没嵌入字体的中文 PDF 会缺字。要绝对地址，worker 里的相对地址不是按页面算的。
 */
export function pdfDataUrls(): { cMapUrl: string; standardFontDataUrl: string } {
  const base = new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI).href;
  return { cMapUrl: `${base}cmaps/`, standardFontDataUrl: `${base}standard_fonts/` };
}

const MIN_PAGE_SCALE = 0.2;
/** 小页 PDF 最多放大到 1.6 倍，免得被拉糊。 */
const MAX_PAGE_SCALE = 1.6;

/** 按可用宽度铺满一页时的缩放。 */
export function fitScale(pageWidth: number, available: number): number {
  return Math.min(MAX_PAGE_SCALE, Math.max(MIN_PAGE_SCALE, available / pageWidth));
}

/**
 * 同时在屏的有好几页，iOS 对 canvas 总内存也有限制，所以单个 canvas 取 800 万像素封顶
 * （常见的 A4 页在 2 倍屏上约 560 万）。
 */
const MAX_CANVAS_PIXELS = 8_000_000;
const MAX_DEVICE_RATIO = 2;

/** canvas 相对显示尺寸的像素倍率：跟着屏幕密度走，但不超过 2 倍，也不让总像素超过上限。 */
export function canvasRatio(width: number, height: number, devicePixelRatio: number): number {
  const byArea = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
  return Math.min(devicePixelRatio, MAX_DEVICE_RATIO, byArea);
}
