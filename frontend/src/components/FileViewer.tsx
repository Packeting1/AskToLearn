import { CloseOutlined, FileTextOutlined, ScissorOutlined } from "@ant-design/icons";
import { Button, Flex, Tooltip } from "antd";
import { useEffect, useRef, useState } from "react";

import { useSelectionQuote } from "../hooks/useSelectionQuote";
import { cropImage, fileKind, stripUnsafeLinks } from "../lib/fileViewer";
import type { ConversationSummary } from "../lib/history";
import { CropOverlay } from "./CropOverlay";
import { PdfPages } from "./PdfPages";
import { SelectionToolbar } from "./SelectionToolbar";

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
  onBookmark?: (text: string) => void;
  onClose: () => void;
  /** PDF 里当前主要可见的页码。 */
  onPage?: (page: number) => void;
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
  onClose,
  onPage,
}: FileViewerProps) {
  const kind = fileKind(file.name);
  const legacyDoc = kind === "word" && file.name.toLowerCase().endsWith(".doc");
  const scrollRef = useRef<HTMLDivElement>(null);
  const { pending, dismiss } = useSelectionQuote(scrollRef);
  const [cropMode, setCropMode] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [html, setHtml] = useState<string>();
  const imageRef = useRef<HTMLImageElement>(null);

  // object URL 在 effect 里建和收：StrictMode 下 effect 会跑两次，放在渲染里建的话第一次清理就把它收掉了。
  useEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    const url = URL.createObjectURL(file);
    image.src = url;
    return () => URL.revokeObjectURL(url);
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
            <PdfPages
              file={file}
              scrollRef={scrollRef}
              cropMode={cropMode}
              onCrop={takeCrop}
              onPage={onPage}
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
          {kind === "image" && (
            <div className="reader-image">
              <img ref={imageRef} alt={file.name} onError={() => setNotice("打不开这张图片")} />
              {cropMode && (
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
          {notice && <p className="reader-hint">{notice}</p>}
        </div>
      </div>

      {pending && (
        <SelectionToolbar
          pending={pending}
          dismiss={dismiss}
          onBranch={onQuoteText}
          onBookmark={onBookmark}
          branchLabel="子会话"
        />
      )}
    </section>
  );
}
