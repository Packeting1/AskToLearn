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
