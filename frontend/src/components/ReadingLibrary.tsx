import {
  FileImageOutlined, FilePdfOutlined, FileWordOutlined, ImportOutlined,
  PushpinFilled, PushpinOutlined, ReadOutlined, RightOutlined,
} from "@ant-design/icons";
import { Alert, App as AntApp, Button, Input } from "antd";
import { useMemo, useState } from "react";

import { type ReadingDocument, formatFileSize } from "../lib/readingLibrary";
import { LoadingBlock } from "./Loading";
import { StudyPanel } from "./StudyPanel";
import "../styles/reading-library.css";

interface ReadingLibraryProps {
  open: boolean;
  items?: ReadingDocument[];
  failed: boolean;
  importing: boolean;
  onRetry: () => void;
  onClose: () => void;
  onPick: () => void;
  onRead: (item: ReadingDocument) => void;
  onPin: (item: ReadingDocument) => void;
  onRemove: (item: ReadingDocument) => Promise<void>;
}

const KINDS = {
  pdf: { label: "PDF", Icon: FilePdfOutlined },
  word: { label: "Word", Icon: FileWordOutlined },
  image: { label: "图片", Icon: FileImageOutlined },
};

function readingLabel(item: ReadingDocument): string {
  if (item.position?.kind === "pdf") return `第 ${item.position.page} 页`;
  if (item.position?.kind === "word") return `读到 ${Math.round(item.position.progress * 100)}%`;
  return item.openedAt === undefined ? "待读" : "读过";
}

export function ReadingLibrary({
  open, items, failed, importing, onRetry, onClose, onPick, onRead, onPin, onRemove,
}: ReadingLibraryProps) {
  const { modal } = AntApp.useApp();
  const [query, setQuery] = useState("");
  const needle = query.trim().normalize("NFKC").toLocaleLowerCase();
  const sorted = useMemo(
    () => [...(items ?? [])].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
        (b.openedAt ?? b.addedAt) - (a.openedAt ?? a.addedAt),
    ),
    [items],
  );
  const recent = items?.reduce<ReadingDocument | undefined>(
    (last, item) => (item.openedAt ?? 0) > (last?.openedAt ?? 0) ? item : last,
    undefined,
  );
  const visible = needle
    ? sorted.filter((item) => item.name.normalize("NFKC").toLocaleLowerCase().includes(needle))
    : sorted;

  return (
    <StudyPanel
      open={open}
      title="学习资料"
      className="reading-library"
      onClose={onClose}
      extra={(
        <Button type="primary" icon={<ImportOutlined />} loading={importing} onClick={onPick}>
          导入文件
        </Button>
      )}
    >
      <div className="reading-library-content">
        {failed && (
          <Alert
            type="error"
            title="无法读取本机资料"
            action={<Button size="small" onClick={onRetry}>重试</Button>}
          />
        )}
        {!items && !failed && <LoadingBlock label="正在读取资料" />}
        {items?.length === 0 && !failed && (
          <div className="reading-empty">
            <ReadOutlined aria-hidden />
            <h2>把常用讲义和资料放在这里</h2>
            <p>支持 PDF、Word（.docx）和图片。资料保存在当前设备，可离线打开。</p>
          </div>
        )}
        {items && items.length > 0 && (
          <>
            {!needle && recent && (
              <button type="button" className="reading-recent" onClick={() => onRead(recent)}>
                <ReadOutlined aria-hidden />
                <span>
                  <strong>继续阅读</strong>
                  <span className="reading-recent-detail">{recent.name} · {readingLabel(recent)}</span>
                </span>
                <RightOutlined aria-hidden />
              </button>
            )}
            <div className="reading-list-head">
              <h2>全部资料 <small>{items.length}</small></h2>
              <Input
                allowClear
                aria-label="搜索资料"
                placeholder="按文件名搜索"
                value={query}
                enterKeyHint="search"
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            {visible.length === 0 && <p className="reading-list-empty" role="status">没有匹配的资料</p>}
            <ul className="reading-list">
              {visible.map((item) => {
                const { Icon, label } = KINDS[item.kind];
                return (
                  <li key={item.id} className="reading-row">
                    <button type="button" className="reading-open" onClick={() => onRead(item)}>
                      <span className="reading-file-icon"><Icon aria-hidden /></span>
                      <span className="reading-file-label">
                        <strong>{item.name}</strong>
                        <small>{label} · {formatFileSize(item.size)} · {readingLabel(item)}</small>
                      </span>
                    </button>
                    <div className="reading-row-actions">
                      <Button
                        type="text"
                        icon={item.pinned ? <PushpinFilled /> : <PushpinOutlined />}
                        aria-label={`置顶 ${item.name}`}
                        aria-pressed={Boolean(item.pinned)}
                        onClick={() => onPin(item)}
                      />
                      <Button
                        type="text"
                        aria-label={`移除 ${item.name}`}
                        onClick={() => {
                          modal.confirm({
                            title: "移除这份资料？",
                            content: `《${item.name}》的本机副本和阅读进度会被移除。原文件、摘录和相关对话仍然保留。`,
                            okText: "移除",
                            okButtonProps: { danger: true },
                            cancelText: "取消",
                            onOk: () => onRemove(item),
                          });
                        }}
                      >移除</Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </StudyPanel>
  );
}
