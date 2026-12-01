import {
  BranchesOutlined,
  CloseOutlined,
  CopyOutlined,
  FileTextOutlined,
  ScissorOutlined,
} from "@ant-design/icons";
import { App as AntApp, Button, Flex, Tooltip } from "antd";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";

import { useSelectionQuote } from "../hooks/useSelectionQuote";
import { copyText } from "../lib/clipboard";
import {
  type CropRect,
  MAX_PDF_PAGES,
  cropElement,
  fileKind,
  stripUnsafeLinks,
} from "../lib/fileViewer";
import type { ConversationSummary } from "../lib/history";
import { loadPdfjs } from "../lib/pdf";

interface FileViewerProps {
  file: File;
  /** 从这份文件开出来的子会话，列在标题栏里，随时能点开。 */
  sessions: ConversationSummary[];
  onOpenChild: (id: string) => void;
  /** 选中文字后开子会话。 */
  onQuoteText: (text: string) => void;
  /** 框选一块（扫描页或图片）后开子会话。 */
  onQuoteImage: (file: File) => void;
  onClose: () => void;
}

const MIN_CROP_PX = 12;

/** 关掉文件时把 worker 和缓存放掉，免得连着开几个 PDF 一直占内存。 */
function freeDocument(loading: PDFDocumentLoadingTask | undefined): void {
  void loading?.destroy().catch(() => undefined);
}

interface Corner {
  x: number;
  y: number;
}

function rectBetween(from: Corner, to: Corner): CropRect {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  };
}

/** 在内容上拉一个框，松手就把这块交给调用方。 */
function CropOverlay({ onCrop }: { onCrop: (rect: CropRect) => void }) {
  const [rect, setRect] = useState<CropRect>();
  const start = useRef<Corner | undefined>(undefined);

  function pointOf(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(box.width, Math.max(0, event.clientX - box.left)),
      y: Math.min(box.height, Math.max(0, event.clientY - box.top)),
    };
  }

  return (
    <div
      className="crop-overlay"
      onPointerDown={(event) => {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // 合成事件或老浏览器拿不到指针捕获，按坐标画就行。
        }
        start.current = pointOf(event);
        setRect(undefined);
      }}
      onPointerMove={(event) => {
        const from = start.current;
        if (!from) return;
        setRect(rectBetween(from, pointOf(event)));
      }}
      onPointerUp={(event) => {
        const from = start.current;
        start.current = undefined;
        if (!from) return;
        const box = rectBetween(from, pointOf(event));
        setRect(undefined);
        if (box.width >= MIN_CROP_PX && box.height >= MIN_CROP_PX) onCrop(box);
      }}
      // 系统手势或切到后台会取消指针；不清掉的话，之后悬停也会拉出一个没按下的框。
      onPointerCancel={() => {
        start.current = undefined;
        setRect(undefined);
      }}
    >
      {rect && (
        <div
          className="crop-rect"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        />
      )}
    </div>
  );
}

interface PdfPageProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  width: number;
  cropMode: boolean;
  onCrop: (canvas: HTMLCanvasElement, rect: CropRect) => void;
}

/** 一页 PDF：画到 canvas 上，再盖一层透明的文字层，选中文字才拿得到原文。 */
function PdfPage({ doc, pageNumber, width, cropMode, onCrop }: PdfPageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task: RenderTask | undefined;

    void (async () => {
      const module = await loadPdfjs();
      const page = await doc.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      // 按可用宽度铺满，最多放大到 1.6 倍，免得小页 PDF 被拉糊。
      const scale = Math.min(1.6, Math.max(0.2, width / base.width));
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const text = textRef.current;
      if (cancelled || !canvas || !text) return;

      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(viewport.width * ratio);
      canvas.height = Math.round(viewport.height * ratio);
      canvas.style.width = `${Math.round(viewport.width)}px`;
      canvas.style.height = `${Math.round(viewport.height)}px`;
      setSize({ width: Math.round(viewport.width), height: Math.round(viewport.height) });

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

      text.replaceChildren();
      text.style.setProperty("--total-scale-factor", String(scale));
      const layer = new module.TextLayer({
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
    };
  }, [doc, pageNumber, width]);

  return (
    <div
      className="pdf-page"
      style={{ width: size.width || undefined, height: size.height || undefined }}
    >
      <canvas ref={canvasRef} className="pdf-canvas" />
      <div ref={textRef} className="textLayer" />
      {cropMode && size.width > 0 && (
        <CropOverlay
          onCrop={(rect) => {
            const canvas = canvasRef.current;
            if (canvas) onCrop(canvas, rect);
          }}
        />
      )}
      {failed && <p className="reader-hint">这一页画不出来。</p>}
    </div>
  );
}

interface PdfViewProps {
  file: File;
  cropMode: boolean;
  onCrop: (canvas: HTMLCanvasElement, rect: CropRect) => void;
  onError: (message: string) => void;
}

function PdfView({ file, cropMode, onCrop, onError }: PdfViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [width, setWidth] = useState(0);
  const failure = useRef(onError);
  useEffect(() => {
    failure.current = onError;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry.contentRect.width)),
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    let loading: PDFDocumentLoadingTask | undefined;
    void (async () => {
      const module = await loadPdfjs();
      const data = new Uint8Array(await file.arrayBuffer());
      // 读文件期间已经被关掉：这时还没有加载任务可销毁，别再创建一个没人释放的。
      if (!active) return;
      loading = module.getDocument({ data });
      const document = await loading.promise;
      if (!active) return;
      setDoc(document);
    })().catch((error: unknown) => {
      if (active) {
        failure.current(error instanceof Error ? error.message : "打不开这个 PDF");
      }
    });
    return () => {
      active = false;
      freeDocument(loading);
    };
  }, [file]);

  const pages = doc ? Math.min(doc.numPages, MAX_PDF_PAGES) : 0;

  return (
    <div className="pdf-doc" ref={hostRef}>
      {!doc && <p className="reader-hint">正在打开 PDF…</p>}
      {doc && doc.numPages > MAX_PDF_PAGES && (
        <p className="reader-hint">
          这个 PDF 有 {doc.numPages} 页，先显示前 {MAX_PDF_PAGES} 页。
        </p>
      )}
      {doc &&
        width > 0 &&
        Array.from({ length: pages }, (_, index) => (
          <PdfPage
            key={index + 1}
            doc={doc}
            pageNumber={index + 1}
            width={width}
            cropMode={cropMode}
            onCrop={onCrop}
          />
        ))}
    </div>
  );
}

/**
 * 文件阅读器：在软件里看 PDF / Word / 图片，选中文字或框选一块就能开子会话。
 * PDF 和图片的框选都从已经渲染出来的画布上裁，看到什么就发什么。
 */
export function FileViewer({
  file,
  sessions,
  onOpenChild,
  onQuoteText,
  onQuoteImage,
  onClose,
}: FileViewerProps) {
  const kind = fileKind(file.name);
  const legacyDoc = kind === "word" && file.name.toLowerCase().endsWith(".doc");
  const scrollRef = useRef<HTMLDivElement>(null);
  const { pending, dismiss } = useSelectionQuote(scrollRef);
  const { message } = AntApp.useApp();
  const [cropMode, setCropMode] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [html, setHtml] = useState<string>();
  const [imageSrc, setImageSrc] = useState<string>();
  const imageRef = useRef<HTMLImageElement>(null);

  // 用 data URL 而不是 object URL：StrictMode 下 effect 会挂载两次，
  // object URL 在第一次清理时就被 revoke 掉，图片反而显示不出来。
  useEffect(() => {
    if (kind !== "image") return;
    let active = true;
    const reader = new FileReader();
    reader.onload = () => {
      if (active) setImageSrc(String(reader.result));
    };
    reader.onerror = () => {
      if (active) setNotice("打不开这张图片");
    };
    reader.readAsDataURL(file);
    return () => {
      active = false;
      reader.abort();
    };
  }, [file, kind]);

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

  async function crop(source: HTMLCanvasElement | HTMLImageElement, rect: CropRect) {
    setNotice(undefined);
    const cropped = await cropElement(source, rect);
    if (!cropped) {
      setNotice("这块裁不出来，换一块试试");
      return;
    }
    setCropMode(false);
    onQuoteImage(cropped);
  }

  function copySelection(text: string) {
    void copyText(text).then((ok) => {
      if (ok) message.success("已复制");
      else message.warning("复制失败，手动选一下吧");
    });
    dismiss();
  }

  const canCrop = kind === "pdf" || kind === "image";

  return (
    <section className="file-reader" role="dialog" aria-label="文件">
      <header className="reader-head">
        <FileTextOutlined className="reader-icon" />
        <span className="reader-name" title={file.name}>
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
          {canCrop && (
            <Tooltip title="拉一个框，把这块裁出来问">
              <Button
                size="small"
                type={cropMode ? "primary" : "default"}
                icon={<ScissorOutlined />}
                onClick={() => setCropMode((on) => !on)}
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
            <PdfView
              file={file}
              cropMode={cropMode}
              onCrop={(canvas, rect) => void crop(canvas, rect)}
              onError={(text) => setNotice(`打不开这个 PDF：${text}`)}
            />
          )}
          {kind === "word" &&
            (legacyDoc ? (
              <p className="reader-hint">旧版 .doc 打不开，用 Word 另存为 .docx 再试</p>
            ) : html !== undefined ? (
              <div className="reader-word" dangerouslySetInnerHTML={{ __html: html }} />
            ) : (
              !notice && <p className="reader-hint">正在打开 Word…</p>
            ))}
          {kind === "image" && imageSrc && (
            <div className="reader-image">
              <img ref={imageRef} src={imageSrc} alt={file.name} />
              {cropMode && (
                <CropOverlay
                  onCrop={(rect) => {
                    const image = imageRef.current;
                    if (image) void crop(image, rect);
                  }}
                />
              )}
            </div>
          )}
          {kind === "other" && (
            <p className="reader-hint">这种文件还打不开，先支持 PDF、Word（.docx）和图片。</p>
          )}
          {notice && <p className="reader-hint">{notice}</p>}
        </div>
      </div>

      {pending && (
        <div
          className={pending.docked ? "selection-toolbar docked" : "selection-toolbar"}
          style={pending.docked ? undefined : { top: pending.top, left: pending.left }}
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
        >
          <Button
            type="text"
            size="small"
            icon={<CopyOutlined />}
            onClick={() => copySelection(pending.quote)}
          >
            复制
          </Button>
          <Button
            type="text"
            size="small"
            icon={<BranchesOutlined />}
            onClick={() => {
              const text = pending.quote;
              dismiss();
              window.getSelection()?.removeAllRanges();
              onQuoteText(text);
            }}
          >
            子会话
          </Button>
        </div>
      )}
    </section>
  );
}
