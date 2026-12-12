import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { isTouchDevice } from "../lib/platform";
import { limitQuote } from "../lib/quote";
import { rangeToQuote, selectedQuote } from "../lib/selection";
import {
  type HandlePoints,
  type SelectionRect,
  type TouchPoint,
  handlePoints,
  pointAt,
  rangeBetween,
  selectionRects,
  snapPoint,
  wordRangeAt,
} from "../lib/touchQuote";

export interface PendingSelection {
  /** 选中的文字，可以直接引用或朗读。 */
  quote: string;
  /** 选中的是助手回答里的文字时，所属消息的 id；子引用要挂在这条消息上。 */
  messageId?: string;
  pdfPage?: number;
  /** 操作条的位置（视口坐标，居中于选区上方）。 */
  top: number;
  left: number;
  /**
   * 触屏上 iOS 自己会在选区旁弹出"拷贝 / 查询"菜单，再跟着选区浮一条就叠在一起了，
   * 所以改成停靠在固定位置，位置由样式决定，top / left 不用。
   */
  docked: boolean;
  /** 触屏自选的选区两端（视口坐标），用来画两个可拖动的圆点；系统选区没有。 */
  handles?: HandlePoints;
  /** 触屏自选的每一行（视口坐标），铺一层自己的浅色底。 */
  rects?: SelectionRect[];
}

/** 操作条大致宽度的一半，用来把它夹在窗口里。 */
const HALF_TOOLBAR = 170;

/** 长按多久算「选中这个词」。 */
const LONG_PRESS_MS = 450;
/** 手指移动超过这个距离就当成滚动 / 拖拽，不再等长按。 */
const MOVE_TOLERANCE = 10;

/**
 * 触屏上怎么选文字：
 * - `native`：系统原生选区（文件阅读器用；PDF / Word 的字只能这样选）；
 * - `handles`：关掉系统选区（见 App.css 里 `pointer: coarse` 的 `user-select: none`），
 *   长按选一个词，再拖两端的圆点选半句话。系统那条「拷贝 / 查询 / 翻译」不会出来。
 */
type TouchSelection = "native" | "handles";

function readSelection(container: HTMLElement | null): PendingSelection | undefined {
  const selection = typeof window === "undefined" ? null : window.getSelection();
  const quote = selectedQuote(container, selection);
  if (!quote || !selection || selection.rangeCount === 0) return undefined;

  const range = selection.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  const node = range.commonAncestorContainer;
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  const answer = element?.closest(".answer[data-message-id]") as HTMLElement | null;
  const start = range.startContainer;
  const page = (start instanceof Element ? start : start.parentElement)
    ?.closest<HTMLElement>(".pdf-page[data-page]")?.dataset.page;

  return {
    quote,
    messageId: answer?.dataset.messageId,
    ...(page ? { pdfPage: Number(page) } : {}),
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
export function useSelectionQuote(
  containerRef: RefObject<HTMLElement | null>,
  { touch = "native" }: { touch?: TouchSelection } = {},
) {
  const [pending, setPending] = useState<PendingSelection>();
  const resetRef = useRef<() => void>(() => {});

  useEffect(() => {
    // 触屏 + handles 模式：不碰系统选区，长按选词、拖圆点加长。
    if (isTouchDevice() && touch === "handles") {
      let press: number | undefined;
      let origin: { x: number; y: number } | undefined;
      let drag: "start" | "end" | undefined;
      let selection: { start: TouchPoint; end: TouchPoint; messageId?: string } | undefined;

      const reset = () => {
        selection = undefined;
        drag = undefined;
      };
      resetRef.current = reset;

      const cancelPress = () => {
        if (press !== undefined) {
          window.clearTimeout(press);
          press = undefined;
        }
        origin = undefined;
      };

      const show = () => {
        if (!selection) return;
        const range = rangeBetween(selection.start, selection.end);
        const quote = limitQuote(rangeToQuote(range));
        if (!quote) {
          reset();
          setPending(undefined);
          return;
        }
        setPending({
          quote,
          messageId: selection.messageId,
          docked: true,
          top: 0,
          left: 0,
          handles: handlePoints(range),
          rects: selectionRects(range),
        });
      };

      const pick = (target: Element, x: number, y: number): boolean => {
        const range = wordRangeAt(x, y);
        if (!range) return false;
        const block = target.closest("p, li, td, th, blockquote, pre, h1, h2, h3, h4, h5, h6");
        reset();
        selection = {
          start: { node: range.startContainer, offset: range.startOffset },
          end: { node: range.endContainer, offset: range.endOffset },
          messageId:
            block?.closest(".answer[data-message-id]")?.getAttribute("data-message-id") ?? undefined,
        };
        show();
        return true;
      };

      const onDown = (event: PointerEvent) => {
        // 鼠标 / 触控板不走长按，保留桌面上的原生选区。
        if (event.pointerType === "mouse") return;
        const target = event.target instanceof Element ? event.target : undefined;
        if (!target || target.closest(".selection-toolbar, [data-quote-handle]")) return;
        // 只有正文能开始选区；按钮、标签、列表行上长按不要选到它们的文字。
        if (!target.closest(".markdown, .question-text, .question-quote")) return;
        // 按在别处 = 收起上一次的选择。
        reset();
        setPending(undefined);
        cancelPress();
        origin = { x: event.clientX, y: event.clientY };
        press = window.setTimeout(() => {
          press = undefined;
          origin = undefined;
          // 长按住不放继续滑，就当在拖右端（和 iOS 一样）。
          if (pick(target, event.clientX, event.clientY)) drag = "end";
        }, LONG_PRESS_MS);
      };

      // 手柄在消息区外面（固定定位），要单独接住按下：否则会走成长按。
      const onHandleDown = (event: PointerEvent) => {
        const target = event.target instanceof Element ? event.target.closest("[data-quote-handle]") : null;
        if (!target || !selection) return;
        drag = target.getAttribute("data-quote-handle") === "start" ? "start" : "end";
        event.preventDefault();
        event.stopPropagation();
      };

      const onMove = (event: PointerEvent) => {
        if (drag && selection) {
          const point = pointAt(event.clientX, event.clientY);
          if (!point) return;
          const snapped = snapPoint(point, drag);
          if (drag === "start") selection.start = snapped;
          else selection.end = snapped;
          show();
          return;
        }
        if (!origin) return;
        if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > MOVE_TOLERANCE) {
          cancelPress();
        }
      };

      const onUp = () => {
        if (drag) {
          drag = undefined;
          return;
        }
        cancelPress();
      };

      const onScroll = () => {
        cancelPress();
        if (!selection) return;
        reset();
        setPending(undefined);
      };

      const node = containerRef.current;
      node?.addEventListener("pointerdown", onDown);
      document.addEventListener("pointerdown", onHandleDown, true);
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onUp, true);
      window.addEventListener("scroll", onScroll, true);
      return () => {
        cancelPress();
        node?.removeEventListener("pointerdown", onDown);
        document.removeEventListener("pointerdown", onHandleDown, true);
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);
        window.removeEventListener("scroll", onScroll, true);
      };
    }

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
  }, [containerRef, touch]);

  /** 收起操作条，同时收掉浏览器里的选区和自己画的高亮。 */
  const dismiss = useCallback(() => {
    setPending(undefined);
    resetRef.current();
    window.getSelection()?.removeAllRanges();
  }, []);

  return { pending, dismiss };
}
