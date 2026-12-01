import { type RefObject, useCallback, useEffect, useState } from "react";

import { selectedQuote } from "../lib/selection";

/**
 * 选中消息里的文字后浮出"引用提问"按钮。
 * 只在消息区里选中才算，避免选中侧栏、输入框时也弹出来。
 */
export function useSelectionQuote(containerRef: RefObject<HTMLElement | null>) {
  /** 当前选中、可以引用的文字。 */
  const [pending, setPending] = useState<string>();

  useEffect(() => {
    let timer: number | undefined;

    const update = () => setPending(selectedQuote(containerRef.current, window.getSelection()));

    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(update, 120);
    };

    document.addEventListener("selectionchange", schedule);
    window.addEventListener("pointerup", schedule);
    window.addEventListener("keyup", schedule);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("selectionchange", schedule);
      window.removeEventListener("pointerup", schedule);
      window.removeEventListener("keyup", schedule);
    };
  }, [containerRef]);

  const dismiss = useCallback(() => setPending(undefined), []);

  return { pending, dismiss };
}
