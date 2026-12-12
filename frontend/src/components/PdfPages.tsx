import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask, TextLayer } from "pdfjs-dist";
import { Button } from "antd";
import { type RefObject, memo, useEffect, useLayoutEffect, useRef, useState } from "react";

import { type CropRect, cropPdfPage } from "../lib/fileViewer";
import { canvasRatio, fitScale, loadPdfjs, pdfDataUrls } from "../lib/pdf";
import { CropOverlay } from "./CropOverlay";
import { LoadingBlock } from "./Loading";

/** 离可见区域一屏之内的页就开始画，翻页时不会先看到空白。 */
const PREFETCH_MARGIN = "100% 0px";
const RESIZE_DEBOUNCE_MS = 150;
/** 页面露出的面积随滚动连续变化，阈值密一点才能及时发现"哪页露得最多"换了。 */
const VISIBLE_THRESHOLDS = Array.from({ length: 11 }, (_, index) => index / 10);

interface PageSize {
  width: number;
  height: number;
}

interface PdfPageProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  /** 缩放为 1 时的页面尺寸。 */
  size: PageSize;
  /** 版面可用宽度。 */
  available: number;
  /** 在可见区域附近：只有这时才占 canvas 和文字层，滚远了就释放。 */
  active: boolean;
  cropMode: boolean;
  onCropped: (image: File | undefined) => void;
}

/** 一页 PDF：占位保持版面，进入可见区域后画到 canvas 上，再盖一层透明的文字层，选中文字才拿得到原文。 */
const PdfPage = memo(function PdfPage({
  doc,
  pageNumber,
  size,
  available,
  active,
  cropMode,
  onCropped,
}: PdfPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const scale = fitScale(size.width, available);
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);

  useEffect(() => {
    const canvas = canvasRef.current;
    const text = textRef.current;
    if (!active || !canvas || !text) return;
    let cancelled = false;
    let task: RenderTask | undefined;
    let layer: TextLayer | undefined;
    let release: (() => void) | undefined;

    void (async () => {
      const module = await loadPdfjs();
      if (cancelled) return;
      // 之前失败过的页在重新进入可见区域时要给一次重画的机会。
      setFailed(false);
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      release = () => page.cleanup();
      const viewport = page.getViewport({ scale });
      const ratio = canvasRatio(viewport.width, viewport.height, window.devicePixelRatio || 1);
      canvas.width = Math.round(viewport.width * ratio);
      canvas.height = Math.round(viewport.height * ratio);

      const context = canvas.getContext("2d");
      if (!context) return;
      task = page.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });
      await task.promise;
      if (cancelled) return;

      text.style.setProperty("--total-scale-factor", String(scale));
      layer = new module.TextLayer({
        textContentSource: page.streamTextContent(),
        container: text,
        viewport,
      });
      await layer.render();
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });

    return () => {
      cancelled = true;
      task?.cancel();
      layer?.cancel();
      release?.();
      // 只把 canvas 移出 DOM 不会还内存，iOS 上要把尺寸归零才会释放像素缓冲。
      canvas.width = 0;
      canvas.height = 0;
      text.replaceChildren();
    };
  }, [active, doc, pageNumber, scale]);

  return (
    <div
      className="pdf-page"
      data-page={pageNumber}
      // 页数多时让浏览器跳过离屏页的内部布局 / 绘制；占位尺寸已经由 width / height 固定，不会影响滚动高度。
      style={{
        width,
        height,
        contentVisibility: "auto",
        containIntrinsicSize: `${width}px ${height}px`,
      }}
    >
      <canvas ref={canvasRef} className="pdf-canvas" style={{ width, height }} />
      <div ref={textRef} className="textLayer" />
      {cropMode && active && (
        <CropOverlay
          onCrop={(rect: CropRect) =>
            void doc
              .getPage(pageNumber)
              .then((page) => cropPdfPage(page, scale, rect))
              .catch(() => undefined)
              .then(onCropped)
          }
        />
      )}
      {failed && <p className="reader-hint">这一页画不出来。</p>}
    </div>
  );
});

interface PdfPagesProps {
  file: File;
  /** 滚动容器：判断哪些页在可见区域附近要以它为准。 */
  scrollRef: RefObject<HTMLElement | null>;
  cropMode: boolean;
  /** 框选的结果；裁不出来时是 undefined。 */
  onCrop: (image: File | undefined) => void;
  onError: (message: string) => void;
  /** 点「重试」时清掉父层旧的错误提示。 */
  onRetry?: () => void;
  /** 当前露出最多的那一页（从 1 数起）；只在页码变了才调用。 */
  onPage?: (page: number) => void;
  jump?: { page: number };
  onPageCount?: (count: number) => void;
}

interface Loaded {
  doc: PDFDocumentProxy;
  sizes: PageSize[];
}

/** 关掉文件时把 worker 和缓存放掉，免得连着开几个 PDF 一直占内存。 */
function freeDocument(loading: PDFDocumentLoadingTask | undefined): void {
  void loading?.destroy().catch(() => undefined);
}

/**
 * 整份 PDF 的懒渲染：先量出每一页的尺寸、用占位撑起完整的滚动高度，
 * 再只给可见区域附近的页画 canvas，页数多也不会把内存吃光。
 */
export function PdfPages({
  file,
  scrollRef,
  cropMode,
  onCrop,
  onError,
  onRetry,
  onPage,
  jump,
  onPageCount,
}: PdfPagesProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<Loaded>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [width, setWidth] = useState(0);
  const [near, setNear] = useState<ReadonlySet<number>>(() => new Set());
  const latest = useRef({ onCrop, onError, onRetry, onPage, onPageCount });
  useEffect(() => {
    latest.current = { onCrop, onError, onRetry, onPage, onPageCount };
  }, [onCrop, onError, onRetry, onPage, onPageCount]);
  const [onCropped] = useState(() => (image: File | undefined) => latest.current.onCrop(image));

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let timer: number | undefined;
    // 第一次量到宽度马上用，之后拖动窗口时才防抖：每变一次宽度所有页的尺寸都要重算。
    let delay = 0;
    const observer = new ResizeObserver(([entry]) => {
      window.clearTimeout(timer);
      const next = Math.round(entry.contentRect.width);
      timer = window.setTimeout(() => setWidth(next), delay);
      delay = RESIZE_DEBOUNCE_MS;
    });
    observer.observe(host);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let loading: PDFDocumentLoadingTask | undefined;
    void (async () => {
      const module = await loadPdfjs();
      const data = new Uint8Array(await file.arrayBuffer());
      // 读文件期间已经被关掉：这时还没有加载任务可销毁，别再创建一个没人释放的。
      if (!active) return;
      loading = module.getDocument({ data, ...pdfDataUrls() });
      const doc = await loading.promise;
      const sizes = await Promise.all(
        Array.from({ length: doc.numPages }, async (_, index) => {
          const { width, height } = (await doc.getPage(index + 1)).getViewport({ scale: 1 });
          return { width, height };
        }),
      );
      if (active) {
        setLoaded({ doc, sizes });
        latest.current.onPageCount?.(doc.numPages);
      }
    })().catch((error: unknown) => {
      if (!active) return;
      setFailed(true);
      latest.current.onError(error instanceof Error ? error.message : "打不开这个 PDF");
    });
    return () => {
      active = false;
      freeDocument(loading);
    };
  }, [file, attempt]);

  const lastJump = useRef<typeof jump>(undefined);
  const visiblePage = useRef(1);
  useLayoutEffect(() => {
    if (!loaded || !width || !jump) return;
    const target = jump === lastJump.current ? visiblePage.current : jump.page;
    lastJump.current = jump;
    const page = Math.min(loaded.sizes.length, Math.max(1, target));
    hostRef.current?.querySelector<HTMLElement>(`.pdf-page[data-page="${page}"]`)
      ?.scrollIntoView({ block: "start" });
  }, [loaded, width, jump]);

  const ready = loaded !== undefined && width > 0;
  useEffect(() => {
    const host = hostRef.current;
    const root = scrollRef.current;
    if (!ready || !host || !root) return;
    const observer = new IntersectionObserver(
      (entries) =>
        setNear((previous) => {
          const next = new Set(previous);
          for (const entry of entries) {
            const page = Number((entry.target as HTMLElement).dataset.page);
            if (entry.isIntersecting) next.add(page);
            else next.delete(page);
          }
          return next;
        }),
      { root, rootMargin: PREFETCH_MARGIN },
    );
    for (const element of host.querySelectorAll(".pdf-page")) observer.observe(element);
    return () => observer.disconnect();
  }, [ready, scrollRef]);

  // 和上面的预取观察者分开：预取的范围比视口大一屏，不能用来判断读者正在看哪一页。
  useEffect(() => {
    const host = hostRef.current;
    const root = scrollRef.current;
    if (!ready || !host || !root) return;
    const shown = new Map<number, number>();
    let reported: number | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const page = Number((entry.target as HTMLElement).dataset.page);
          if (entry.isIntersecting) shown.set(page, entry.intersectionRect.height);
          else shown.delete(page);
        }
        let best: number | undefined;
        for (const [page, height] of shown) {
          const better = best === undefined || height > shown.get(best)! || (height === shown.get(best) && page < best);
          if (better) best = page;
        }
        if (best !== undefined && best !== reported) {
          reported = best;
          visiblePage.current = best;
          latest.current.onPage?.(best);
        }
      },
      { root, threshold: VISIBLE_THRESHOLDS },
    );
    for (const element of host.querySelectorAll(".pdf-page")) observer.observe(element);
    return () => observer.disconnect();
  }, [ready, scrollRef]);

  function retry() {
    latest.current.onRetry?.();
    setFailed(false);
    setLoaded(undefined);
    setNear(new Set());
    setAttempt((value) => value + 1);
  }

  if (failed) {
    return (
      <div className="pdf-doc" ref={hostRef}>
        <p className="reader-hint">这个 PDF 没能打开。</p>
        <div className="answer-more">
          <Button size="small" onClick={retry}>
            重试
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="pdf-doc" ref={hostRef} aria-busy={!ready}>
      {!ready && <LoadingBlock label="正在打开 PDF" />}
      {ready &&
        loaded.sizes.map((size, index) => (
          <PdfPage
            key={index}
            doc={loaded.doc}
            pageNumber={index + 1}
            size={size}
            available={width}
            active={near.has(index + 1)}
            cropMode={cropMode}
            onCropped={onCropped}
          />
        ))}
    </div>
  );
}
