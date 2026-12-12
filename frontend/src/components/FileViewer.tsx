import {
  CloseOutlined,
  FileTextOutlined,
  LeftOutlined,
  RightOutlined,
  ScissorOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from "@ant-design/icons";
import { Button, Flex, Tooltip } from "antd";
import { useEffect, useRef, useState } from "react";

import { useSelectionQuote } from "../hooks/useSelectionQuote";
import { cropImage, fileKind, stripUnsafeLinks } from "../lib/fileViewer";
import type { ConversationSummary } from "../lib/history";
import type { ReadingPosition } from "../lib/readingLibrary";
import {
  INITIAL_VISUAL_ZOOM,
  type PinchSample,
  type VisualFocus,
  type VisualSize,
  type VisualZoom,
  DOUBLE_TAP_SCALE,
  applyPinch,
  clampPan,
  isZoomed,
  panBy,
  pinchSample,
  resetZoom,
  toggleZoomAt,
  zoomAt,
  zoomBy,
  zoomTransform,
} from "../lib/visualZoom";
import { CropOverlay } from "./CropOverlay";
import { LoadingBlock } from "./Loading";
import { PdfPages } from "./PdfPages";
import { SelectionToolbar } from "./SelectionToolbar";

const ZERO_SIZE: VisualSize = { width: 0, height: 0 };

interface FileViewerProps {
  file: File;
  /** 从这份文件开出来的子会话，列在标题栏里，随时能点开。 */
  sessions: ConversationSummary[];
  onOpenChild: (id: string) => void;
  /** 选中文字后开子会话。 */
  onQuoteText: (text: string) => void;
  /** 框选一块（扫描页或图片）后开子会话。 */
  onQuoteImage: (file: File) => void;
  /** 收藏选中的文字；后端不支持笔记本时不传。 */
  onBookmark?: (text: string, page?: number) => void;
  onPractice?: (text: string, page?: number) => void;
  onClose: () => void;
  /** PDF 里当前主要可见的页码。 */
  onPage?: (page: number) => void;
  initialPosition?: ReadingPosition;
  onPosition?: (position: ReadingPosition) => void;
}

/**
 * 文件阅读器：在软件里看 PDF / Word / 图片，选中文字或框选一块就能开子会话。
 * 框选的 PDF 页重新按更高的清晰度渲染，图片按原图裁，发给模型的是框里的内容。
 */
export function FileViewer({
  file,
  sessions,
  onOpenChild,
  onQuoteText,
  onQuoteImage,
  onBookmark,
  onPractice,
  onClose,
  onPage,
  initialPosition,
  onPosition,
}: FileViewerProps) {
  const kind = fileKind(file.name);
  const legacyDoc = kind === "word" && file.name.toLowerCase().endsWith(".doc");
  const readerRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { pending, dismiss } = useSelectionQuote(scrollRef);
  const [cropMode, setCropMode] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [html, setHtml] = useState<string>();
  const [imageState, setImageState] = useState<"loading" | "ready" | "failed">("loading");
  const [stage, setStage] = useState<VisualSize>(ZERO_SIZE);
  const [zoom, setZoom] = useState<VisualZoom>(INITIAL_VISUAL_ZOOM);
  const [pdfPage, setPdfPage] = useState(
    initialPosition?.kind === "pdf" ? Math.max(1, initialPosition.page) : 1,
  );
  const [pdfPageCount, setPdfPageCount] = useState(0);
  const [jump, setJump] = useState({ page: pdfPage });
  const [editingPage, setEditingPage] = useState<string>();
  const imageRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  /** 按下的指针，坐标相对图片中心；单指平移、双指捏合。 */
  const pointers = useRef(new Map<number, VisualFocus>());
  const pinch = useRef<PinchSample | null>(null);
  const stageRect = useRef<DOMRect | null>(null);

  useEffect(() => {
    const element = scrollRef.current;
    if (kind !== "word" || !element || !html) return;
    let progress = initialPosition?.kind === "word" ? initialPosition.progress : 0;
    let saved = progress;
    let timer: number | undefined;
    const flush = () => {
      window.clearTimeout(timer);
      if (saved !== progress) onPosition?.({ kind: "word", progress });
      saved = progress;
    };
    const restore = () => {
      element.scrollTop = (element.scrollHeight - element.clientHeight) * progress;
    };
    restore();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(restore);
    observer?.observe(element.querySelector(".reader-word")!);
    const report = () => {
      const max = element.scrollHeight - element.clientHeight;
      if (max <= 0) return;
      progress = Math.min(1, Math.max(0, element.scrollTop / max));
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, 300);
    };
    element.addEventListener("scroll", report, { passive: true });
    window.addEventListener("pagehide", flush);
    return () => {
      observer?.disconnect();
      element.removeEventListener("scroll", report);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [kind, html, initialPosition, onPosition]);

  function goToPage(page: number) {
    setEditingPage(undefined);
    if (Number.isInteger(page) && page > 0) setJump({ page: Math.min(page, pdfPageCount) });
  }

  function reportPdfPage(page: number) {
    setPdfPage(page);
    onPage?.(page);
    onPosition?.({ kind: "pdf", page });
  }

  // 打开就把焦点交给阅读器，Tab / 读屏不会还停在后面的对话上；关闭后 useOverlays 会把焦点还给入口。
  useEffect(() => {
    readerRef.current?.focus({ preventScroll: true });
  }, []);

  // object URL 在 effect 里建和收：StrictMode 下 effect 会跑两次，放在渲染里建的话第一次清理就把它收掉了。
  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    const url = URL.createObjectURL(file);
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file, kind]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || imageState !== "ready") return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const next = { width: rect.width, height: rect.height };
      setStage((previous) =>
        previous.width === next.width && previous.height === next.height ? previous : next,
      );
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [imageState]);

  // 图片尺寸变了（窗口旋转、侧栏展开）也不把图拖丢：渲染时按当前尺寸夹一次，不用再写回状态。
  const shownZoom = clampPan(zoom, stage);

  // 触控板捏合在浏览器里是「带 ctrl 的 wheel」；普通滚动照常交给阅读器。
  useEffect(() => {
    const el = stageRef.current;
    if (!el || imageState !== "ready" || cropMode) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const focus = {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      };
      setZoom((now) =>
        zoomBy(
          now,
          Math.exp(-event.deltaY * 0.002),
          { width: rect.width, height: rect.height },
          focus,
        ),
      );
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [cropMode, imageState]);

  function resetPointers() {
    pointers.current.clear();
    pinch.current = null;
    stageRect.current = null;
  }

  const imageFocus = (event: { clientX: number; clientY: number }, rect: DOMRect): VisualFocus => ({
    x: event.clientX - rect.left - rect.width / 2,
    y: event.clientY - rect.top - rect.height / 2,
  });

  const imageSize = (rect: DOMRect): VisualSize => ({
    width: rect.width,
    height: rect.height,
  });

  const pinchOf = (points: Map<number, VisualFocus>): PinchSample | null => {
    const [a, b] = [...points.values()];
    if (!a || !b) return null;
    return pinchSample(a, b);
  };

  function onImagePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const layer = event.currentTarget;
    const rect = layer.getBoundingClientRect();
    stageRect.current = rect;
    layer.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, imageFocus(event, rect));
    pinch.current = pinchOf(pointers.current);
  }

  function onImagePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const rect = stageRect.current ?? event.currentTarget.getBoundingClientRect();
    const next = imageFocus(event, rect);
    pointers.current.set(event.pointerId, next);
    if (pointers.current.size >= 2) {
      const samples = pinchOf(pointers.current);
      const previous = pinch.current;
      pinch.current = samples;
      if (previous && samples) {
        setZoom((now) => applyPinch(now, previous, samples, imageSize(rect)));
      }
      return;
    }
    const dx = next.x - before.x;
    const dy = next.y - before.y;
    if (dx === 0 && dy === 0) return;
    setZoom((now) => panBy(now, dx, dy, imageSize(rect)));
  }

  function onImagePointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    pinch.current = null;
    if (pointers.current.size === 0) stageRect.current = null;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // 指针已经没了（pointercancel），释放失败不用管。
    }
  }

  function onImageDoubleClick(event: React.MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    setZoom((now) => toggleZoomAt(now, imageSize(rect), imageFocus(event, rect)));
  }

  function toggleCrop() {
    if (kind === "image" && imageState === "failed") return;
    resetPointers();
    setZoom(INITIAL_VISUAL_ZOOM);
    setCropMode((on) => !on);
  }

  function toggleImageZoom() {
    if (cropMode || imageState !== "ready") return;
    resetPointers();
    if (isZoomed(shownZoom)) {
      setZoom(resetZoom());
      return;
    }
    setZoom(zoomAt(shownZoom, DOUBLE_TAP_SCALE, stage));
  }

  useEffect(() => {
    if (kind !== "word" || legacyDoc) return;
    let active = true;
    void file
      .arrayBuffer()
      .then((buffer) =>
        import("mammoth").then((module) => module.convertToHtml({ arrayBuffer: buffer })),
      )
      .then((result) => {
        if (active) setHtml(stripUnsafeLinks(result.value));
      })
      .catch((error: unknown) => {
        if (active) setNotice(error instanceof Error ? error.message : "打不开这个 Word 文件");
      });
    return () => {
      active = false;
    };
  }, [file, kind, legacyDoc]);

  function takeCrop(cropped: File | undefined) {
    if (!cropped) {
      setNotice("这块裁不出来，换一块试试");
      return;
    }
    setNotice(undefined);
    setCropMode(false);
    onQuoteImage(cropped);
  }

  const canCrop = kind === "pdf" || kind === "image";
  const cropUnavailable = kind === "image" && imageState === "failed";

  return (
    <section
      ref={readerRef}
      className="file-reader"
      role="dialog"
      aria-label={`文件：${file.name}`}
      tabIndex={-1}
      style={{ outline: "none" }}
    >
      <header className="reader-head">
        <FileTextOutlined className="reader-icon" />
        <span className="reader-name" title={file.name} style={{ flex: 1, minWidth: 0 }}>
          {file.name}
        </span>
        <Flex gap={6} align="center" className="reader-tools">
          {sessions.length > 0 && (
            <Flex gap={4} align="center" className="reader-sessions">
              {sessions.map((session) => (
                <Button key={session.id} size="small" onClick={() => onOpenChild(session.id)}>
                  顺便一提 · {session.turns ?? 0}
                </Button>
              ))}
            </Flex>
          )}
          {kind === "image" && (
            <Button
              size="small"
              type="text"
              // 图片没加载完或正在框选时留着位置但不可点，工具条不会在加载完成后突然变宽。
              disabled={imageState !== "ready" || cropMode}
              aria-label={isZoomed(shownZoom) ? "重置图片缩放" : "放大图片"}
              icon={isZoomed(shownZoom) ? <ZoomOutOutlined /> : <ZoomInOutlined />}
              onClick={toggleImageZoom}
            />
          )}
          {kind === "pdf" && pdfPageCount > 0 && (
            <Flex align="center" gap={2} className="reader-pagination">
              <Button
                type="text"
                size="small"
                icon={<LeftOutlined />}
                aria-label="上一页"
                disabled={pdfPage <= 1}
                onClick={() => goToPage(pdfPage - 1)}
              />
              <input
                inputMode="numeric"
                enterKeyHint="go"
                value={editingPage ?? pdfPage}
                aria-label="当前页码"
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setEditingPage(event.target.value.replace(/\D/g, ""))}
                onBlur={() => goToPage(Number(editingPage))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setEditingPage(undefined);
                  }
                }}
              />
              <span>/ {pdfPageCount}</span>
              <Button
                type="text"
                size="small"
                icon={<RightOutlined />}
                aria-label="下一页"
                disabled={pdfPage >= pdfPageCount}
                onClick={() => goToPage(pdfPage + 1)}
              />
            </Flex>
          )}
          {canCrop && (
            <Tooltip title="拉一个框，把这块裁出来问">
              <Button
                size="small"
                type={cropMode ? "primary" : "default"}
                icon={<ScissorOutlined />}
                disabled={cropUnavailable}
                onClick={toggleCrop}
              >
                框选
              </Button>
            </Tooltip>
          )}
          <Button
            size="small"
            type="text"
            aria-label="关闭文件"
            icon={<CloseOutlined />}
            onClick={onClose}
          />
        </Flex>
      </header>

      <div className="reader-scroll" ref={scrollRef}>
        <div className="reader-column">
          {kind === "pdf" && (
            <PdfPages
              file={file}
              scrollRef={scrollRef}
              cropMode={cropMode}
              onCrop={takeCrop}
              onPage={reportPdfPage}
              jump={jump}
              onPageCount={setPdfPageCount}
              onError={(text) => setNotice(`打不开这个 PDF：${text}`)}
              onRetry={() => setNotice(undefined)}
            />
          )}
          {kind === "word" &&
            (legacyDoc ? (
              <p className="reader-hint">旧版 .doc 打不开，用 Word 另存为 .docx 再试</p>
            ) : html !== undefined ? (
              <div className="reader-word" dangerouslySetInnerHTML={{ __html: html }} />
            ) : (
              !notice && <LoadingBlock label="正在打开 Word" />
            ))}
          {kind === "image" && (
            <div
              ref={stageRef}
              className="reader-image"
              // 1 倍时不裁：框选手柄的 44pt 命中区会伸到图片外面。放大后才需要裁掉溢出。
              style={{
                overflow: isZoomed(shownZoom) ? "hidden" : undefined,
                borderRadius: "var(--radius-xs)",
              }}
            >
              {imageState === "loading" && <LoadingBlock label="正在打开图片" />}
              <img
                ref={imageRef}
                alt={file.name}
                draggable={false}
                decoding="async"
                style={{
                  visibility: imageState === "ready" ? "visible" : "hidden",
                  transform: zoomTransform(shownZoom),
                  transformOrigin: "50% 50%",
                  willChange: isZoomed(shownZoom) ? "transform" : undefined,
                }}
                onLoad={() => {
                  resetPointers();
                  setZoom(INITIAL_VISUAL_ZOOM);
                  setImageState("ready");
                }}
                onError={() => {
                  setImageState("failed");
                  setNotice("打不开这张图片");
                }}
              />
              {imageState === "ready" && !cropMode && (
                <div
                  className="reader-image-gesture"
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 1,
                    cursor: isZoomed(shownZoom) ? "grab" : undefined,
                    // 1 倍时把纵向滚动留给页面，只把双指手势接过来；放大后才接管两个方向。
                    touchAction: isZoomed(shownZoom) ? "none" : "pan-y",
                    userSelect: "none",
                    WebkitUserSelect: "none",
                  }}
                  onPointerDown={onImagePointerDown}
                  onPointerMove={onImagePointerMove}
                  onPointerUp={onImagePointerEnd}
                  onPointerCancel={onImagePointerEnd}
                  onLostPointerCapture={onImagePointerEnd}
                  onDoubleClick={onImageDoubleClick}
                />
              )}
              {cropMode && !cropUnavailable && (
                <CropOverlay
                  onCrop={(rect) => {
                    const image = imageRef.current;
                    if (image) void cropImage(image, rect).then(takeCrop);
                  }}
                />
              )}
            </div>
          )}
          {kind === "other" && (
            <p className="reader-hint">这种文件还打不开，先支持 PDF、Word（.docx）和图片。</p>
          )}
          {notice && (
            <p className="reader-hint" role="alert">
              {notice}
            </p>
          )}
        </div>
      </div>

      {pending && (
        <SelectionToolbar
          pending={pending}
          dismiss={dismiss}
          onBranch={onQuoteText}
          onBookmark={onBookmark && ((text) => onBookmark(text, pending.pdfPage))}
          onPractice={onPractice && ((text) => onPractice(text, pending.pdfPage))}
          branchLabel="子会话"
        />
      )}
    </section>
  );
}
