import { DeleteOutlined, DownloadOutlined, PrinterOutlined, ReloadOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";

interface ResultMenuProps {
  busy: boolean;
  note: string;
  onPrintPaper: () => void;
  onPrintAnswers: () => void;
  onDownload: (withAnswers: boolean) => void;
  onRestart: () => void;
  onDelete: () => void;
  onClose: () => void;
}

/** 底部面板形式的「更多」：触屏上比下拉菜单好够，也不会被页面边缘截掉。 */
export function ResultMenu({
  busy,
  note,
  onPrintPaper,
  onPrintAnswers,
  onDownload,
  onRestart,
  onDelete,
  onClose,
}: ResultMenuProps) {
  const [confirming, setConfirming] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const confirmCancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement;
    first.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  // 二次确认出现时原来那颗「删除」已经被换掉，焦点会掉回 body。
  useEffect(() => {
    if (confirming) confirmCancel.current?.focus();
  }, [confirming]);

  // 动作做完先收起面板，再执行：打印和对话框不该叠在面板后面。
  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const items = [
      ...(sheet.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? []),
    ];
    if (items.length === 0) return;
    const firstItem = items[0];
    const lastItem = items[items.length - 1];
    if (event.shiftKey && document.activeElement === firstItem) {
      event.preventDefault();
      lastItem.focus();
    } else if (!event.shiftKey && document.activeElement === lastItem) {
      event.preventDefault();
      firstItem.focus();
    }
  }

  return (
    <>
      <div className="exam-result-sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={sheet}
        className="exam-result-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="更多操作"
        onKeyDown={onKeyDown}
      >
        <div className="exam-result-sheet-group">
          <SheetItem ref={first} icon={<PrinterOutlined />} onClick={run(onPrintPaper)}>
            打印试卷
          </SheetItem>
          <SheetItem icon={<PrinterOutlined />} onClick={run(onPrintAnswers)}>
            打印答案与解析
          </SheetItem>
          <SheetItem icon={<DownloadOutlined />} disabled={busy} onClick={run(() => onDownload(false))}>
            导出 Word（试卷）
          </SheetItem>
          <SheetItem icon={<DownloadOutlined />} disabled={busy} onClick={run(() => onDownload(true))}>
            导出 Word（含答案）
          </SheetItem>
          <SheetItem icon={<ReloadOutlined />} disabled={busy} onClick={run(onRestart)}>
            再考一次
          </SheetItem>
          {confirming ? (
            <div className="exam-result-sheet-confirm" role="alert">
              <p>删除这场考试？试卷、作答和成绩都会删掉。</p>
              <div className="exam-result-sheet-confirm-actions">
                <Button ref={confirmCancel} onClick={() => setConfirming(false)}>
                  取消
                </Button>
                <Button danger type="primary" onClick={run(onDelete)}>
                  删除
                </Button>
              </div>
            </div>
          ) : (
            <SheetItem danger icon={<DeleteOutlined />} onClick={() => setConfirming(true)}>
              删除
            </SheetItem>
          )}
        </div>
        <p className="exam-result-sheet-note">{note}</p>
        <button type="button" className="exam-result-sheet-cancel" onClick={onClose}>
          取消
        </button>
      </div>
    </>
  );
}

function SheetItem({
  icon,
  danger = false,
  disabled = false,
  onClick,
  children,
  ref,
}: {
  icon: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={danger ? "exam-result-sheet-item is-danger" : "exam-result-sheet-item"}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="exam-result-sheet-icon" aria-hidden="true">
        {icon}
      </span>
      {children}
    </button>
  );
}
