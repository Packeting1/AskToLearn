import { ArrowLeftOutlined, CloseOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { type ReactNode, useEffect, useRef } from "react";

import "../../styles/settings.css";

interface SheetProps {
  title: string;
  onClose: () => void;
  /** 有值时标题栏左侧是返回键，Esc 也走返回。 */
  onBack?: () => void;
  /** 标题栏右侧的额外按钮。 */
  extra?: ReactNode;
  /** 页面自己用大标题时，把导航栏那行小字藏起来（文字仍留给读屏和对话框的 aria-label）。 */
  hideTitle?: boolean;
  children: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 设置和个人资料共用的整屏面板：宽窗口居中成一张卡片，窄窗口铺满可见视口。
 * 关掉后焦点回到打开它的那个按钮（antd 的 Modal 以前负责这件事）。
 */
export function Sheet({ title, onClose, onBack, extra, hideTitle, children }: SheetProps) {
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      (onBack ?? onClose)();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack, onClose]);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheet.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <div className="sheet-backdrop">
      <div
        ref={sheet}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const root = sheet.current;
          if (!root) return;
          const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
            (item) => !item.closest("[inert]") && item.getAttribute("aria-hidden") !== "true",
          );
          if (items.length === 0) {
            event.preventDefault();
            root.focus();
            return;
          }
          const first = items[0];
          const last = items[items.length - 1];
          const active = document.activeElement;
          if (event.shiftKey && (active === first || active === root)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <header className="sheet-head">
          {onBack ? (
            <Button type="text" icon={<ArrowLeftOutlined />} aria-label="返回" onClick={onBack} />
          ) : (
            <span className="sheet-head-side" />
          )}
          <h2 className={hideTitle ? "sheet-title is-hidden" : "sheet-title"}>{title}</h2>
          <div className="sheet-head-side sheet-head-extra">
            {extra}
            <Button type="text" icon={<CloseOutlined />} aria-label="关闭" onClick={onClose} />
          </div>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}
