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
    /** 刚主动清掉原生选区，短时间内不要再读一次把操作条收掉。 */
    let ignoreUntil = 0;

    const update = () => setPending(readSelection(containerRef.current));

    const schedule = () => {
      if (Date.now() < ignoreUntil) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(update, 120);
    };

    /**
     * 触屏上 iOS 会在选区旁弹自带菜单（拷贝 / 查询 / 翻译 / 朗读），和我们停靠的操作条重复。
     * 松手时先把选中的文字记下来，再清掉原生选区，系统菜单跟着消失；操作条继续用记下的文字。
     * 必须等 touchend 再清，拖动选择的过程中清掉的话，手柄会消失、选不全。
     */
    const finishTouchSelection = () => {
      if (!isTouchDevice()) return;
      const next = readSelection(containerRef.current);
      if (!next) return;
      setPending(next);
      ignoreUntil = Date.now() + 400;
      window.getSelection()?.removeAllRanges();
    };

    // 触屏上清掉原生选区后点别处不会再有 selectionchange；这里把停靠的操作条收掉，
    // 否则它会一直挂在输入框上方。点操作条自己不算。
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".selection-toolbar")) return;
      if (!isTouchDevice()) return;
      if (window.getSelection()?.toString()) return;
      setPending(undefined);
    };

    // 选区变了一定会有 selectionchange（鼠标、键盘、触摸都一样），不用再听 pointerup / keyup；
    // 滚动不改选区，但操作条的位置要跟着挪。
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("touchend", finishTouchSelection);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", schedule, true);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("touchend", finishTouchSelection);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [containerRef]);

  /** 收起操作条，同时收掉浏览器里的选区。 */
  const dismiss = useCallback(() => {
    setPending(undefined);
    window.getSelection()?.removeAllRanges();
  }, []);

  return { pending, dismiss };
}
