import { CloseOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

interface StudyPanelProps {
  open: boolean;
  title: string;
  onClose: () => void;
  className: string;
  extra?: ReactNode;
  children: ReactNode;
}

/** 学习页面和主导航共享一个工作区，导航在学习页面打开时仍可使用。 */
export function StudyPanel({ open, title, onClose, className, extra, children }: StudyPanelProps) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [visited, setVisited] = useState(open);
  if (open && !visited) setVisited(true);

  useLayoutEffect(() => {
    if (open) heading.current?.focus({ preventScroll: true });
  }, [open]);

  if (!visited && !open) return null;

  return (
    <div className="study-panel-layer" hidden={!open}>
      <div className="study-panel-backdrop" aria-hidden onClick={onClose} />
      <section
        className={`study-panel ${className}`}
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
          event.stopPropagation();
          onClose();
        }}
      >
        <header className="study-panel-header">
          <Button type="text" icon={<CloseOutlined />} aria-label={`关闭${title}`} onClick={onClose} />
          <h1 id={titleId} ref={heading} tabIndex={-1}>{title}</h1>
          {extra && <div className="study-panel-actions">{extra}</div>}
        </header>
        <div className="study-panel-body">{children}</div>
      </section>
    </div>
  );
}
