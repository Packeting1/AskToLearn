import { type RefObject, useCallback, useEffect, useState } from "react";

import { type SelectionAnchor, selectedQuote, selectionAnchor } from "../lib/selection";

export interface PendingQuote extends SelectionAnchor {
  text: string;
}

/**
 * 选中消息里的文字后浮出"引用提问"按钮。
 * 只在消息区里选中才算，避免选中侧栏、输入框时也弹出来。
 */
export function useSelectionQuote(containerRef: RefObject<HTMLElement | null>) {
  const [pending, setPending] = useState<PendingQuote>();

  useEffect(() => {
    let timer: number | undefined;

    const update = () => {
      const selection = window.getSelection();
      const text = selectedQuote(containerRef.current, selection);
      const anchor = selectionAnchor(selection);
      if (!text || !anchor) {
        setPending(undefined);
        return;
      }
      setPending({ text, ...anchor });
    };

    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(update, 120);
    };

    // 滚动后旧坐标就不准了，直接收起按钮。
    const hide = () => setPending(undefined);

    document.addEventListener("selectionchange", schedule);
    window.addEventListener("pointerup", schedule);
    window.addEventListener("keyup", schedule);
    document.addEventListener("scroll", hide, true);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("selectionchange", schedule);
      window.removeEventListener("pointerup", schedule);
      window.removeEventListener("keyup", schedule);
      document.removeEventListener("scroll", hide, true);
    };
  }, [containerRef]);

  const dismiss = useCallback(() => setPending(undefined), []);

  return { pending, dismiss };
}
