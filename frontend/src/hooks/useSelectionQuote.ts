import { type RefObject, useCallback, useEffect, useState } from "react";

import { isTouchDevice } from "../lib/platform";
import { selectedQuote } from "../lib/selection";

export interface PendingSelection {
  /** 选中的文字，可以直接引用或朗读。 */
  quote: string;
  /** 选中的是助手回答里的文字时，所属消息的 id；子引用要挂在这条消息上。 */
  messageId?: string;
  /** 操作条的位置（视口坐标，居中于选区上方）。 */
  top: number;
  left: number;
  /**
   * 触屏上 iOS 自己会在选区旁弹出"拷贝 / 查询"菜单，再跟着选区浮一条就叠在一起了，
   * 所以改成停靠在固定位置，位置由样式决定，top / left 不用。
   */
  docked: boolean;
}

/** 操作条大致宽度的一半，用来把它夹在窗口里。 */
const HALF_TOOLBAR = 170;

function readSelection(container: HTMLElement | null): PendingSelection | undefined {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  const quote = selectedQuote(container, selection);
  if (!quote || !selection || selection.rangeCount === 0) return undefined;

  const range = selection.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  const node = range.commonAncestorContainer;
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  const answer = element?.closest(".answer[data-message-id]") as HTMLElement | null;

  return {
    quote,
    messageId: answer?.dataset.messageId,
    docked: isTouchDevice(),
    top: Math.max(8, rect.top - 46),
    left: Math.min(
      Math.max(rect.left + rect.width / 2, HALF_TOOLBAR),
      window.innerWidth - HALF_TOOLBAR,
    ),
  };
}

/**
 * 在消息区里选中文字后浮出操作条（复制 / 朗读 / 引用 / 子引用）。
 * 只在消息区里选中才算，避免选中侧栏、输入框时也弹出来。
 */
export function useSelectionQuote(containerRef: RefObject<HTMLElement | null>) {
  const [pending, setPending] = useState<PendingSelection>();

  useEffect(() => {
    let timer: number | undefined;

    const update = () => setPending(readSelection(containerRef.current));

    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(update, 120);
    };

    document.addEventListener("selectionchange", schedule);
    window.addEventListener("pointerup", schedule);
    window.addEventListener("keyup", schedule);
    window.addEventListener("scroll", schedule, true);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("selectionchange", schedule);
      window.removeEventListener("pointerup", schedule);
      window.removeEventListener("keyup", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [containerRef]);

  const dismiss = useCallback(() => setPending(undefined), []);

  return { pending, dismiss };
}
