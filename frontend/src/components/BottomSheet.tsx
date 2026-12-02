import { Button, Drawer } from "antd";
import type { ReactNode } from "react";
import "../styles/bottom-sheet.css";

interface BottomSheetProps {
  open: boolean;
  /** 点遮罩、按 Esc 都走这里。 */
  onClose: () => void;
  title: string;
  /** 标题栏右侧的主要动作（默认「完成」，只是关闭）。 */
  actionLabel?: string;
  onAction?: () => void;
  children: ReactNode;
}

/** 从底部升起的面板：手机和 iPad 上拇指够得着，比居中的小弹窗好点。内容多时在里面滚动。 */
export function BottomSheet({ open, onClose, title, actionLabel = "完成", onAction, children }: BottomSheetProps) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement="bottom"
      size="auto"
      push={false}
      closable={false}
      title={title}
      extra={
        <Button type="text" className="bottom-sheet-action" onClick={onAction ?? onClose}>
          {actionLabel}
        </Button>
      }
      className="bottom-sheet"
      destroyOnHidden
    >
      {children}
    </Drawer>
  );
}
