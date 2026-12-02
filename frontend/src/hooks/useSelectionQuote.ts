import { type RefObject, useCallback, useEffect, useState } from "react";

import { isTouchDevice } from "../lib/platform";
import { limitQuote } from "../lib/quote";
import { rangeToQuote, selectedQuote } from "../lib/selection";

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

/** 长按多久算「选中这一段」。 */
const LONG_PRESS_MS = 450;
/** 手指移动超过这个距离就当成滚动 / 拖拽，不再等长按。 */
const MOVE_TOLERANCE = 10;
/** 长按能选中的块级元素：段落、列表项、表格单元格、代码块、标题。 */
const SELECTABLE_BLOCK = "p, li, td, th, blockquote, pre, h1, h2, h3, h4, h5, h6";
/** 长按选中的那一段加这个类；原生选区被关掉了，靠它给视觉反馈。 */
const MARK_CLASS = "quote-selected";

/**
 * 触屏上怎么选文字：
 * - `native`：系统原生选区（文件阅读器用；PDF / Word 的字只能这样选）；
 * - `block`：关掉系统选区（见 App.css 的 `user-select: none`），长按一段由我们自己选中，
 *   系统那条「拷贝 / 查询 / 翻译」也就不会出来。聊天区用它。
 */
type TouchSelection = "native" | "block";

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

/** 把一段的正文转成引用文字（公式会换回 TeX，列表项带 `- `）。 */
function blockQuote(block: Element): string | undefined {
  const range = document.createRange();
  range.selectNodeContents(block);
  return limitQuote(rangeToQuote(range)) || undefined;
}

/** 长按选中的那段：加一层浅色，下一次选择或收起时清掉。 */
function clearMarks(): void {
  document.querySelectorAll(`.${MARK_CLASS}`).forEach((element) => element.classList.remove(MARK_CLASS));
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

  useEffect(() => {
    // 触屏 + block 模式：不碰系统选区，长按一段自己选。
    if (isTouchDevice() && touch === "block") {
      let press: number | undefined;
      let origin: { x: number; y: number } | undefined;

      const cancel = () => {
        if (press !== undefined) {
          window.clearTimeout(press);
          press = undefined;
        }
        origin = undefined;
      };

      const pick = (target: Element) => {
        const container = containerRef.current;
        const block = target.closest(SELECTABLE_BLOCK);
        if (!container || !block || !container.contains(block)) return;
        const quote = blockQuote(block);
        if (!quote) return;
        // 保险：系统选区哪怕起来了也清掉（菜单跟着消失）。
        window.getSelection()?.removeAllRanges();
        clearMarks();
        block.classList.add(MARK_CLASS);
        setPending({
          quote,
          messageId:
            block.closest(".answer[data-message-id]")?.getAttribute("data-message-id") ?? undefined,
          docked: true,
          top: 0,
          left: 0,
        });
      };

      const onDown = (event: PointerEvent) => {
        // 鼠标 / 触控板不走长按，保留桌面上的原生选区。
        if (event.pointerType === "mouse") return;
        const target = event.target instanceof Element ? event.target : undefined;
        if (!target || target.closest(".selection-toolbar")) return;
        // 按在别处 = 收起上一次的操作条。
        setPending(undefined);
        clearMarks();
        cancel();
        origin = { x: event.clientX, y: event.clientY };
        press = window.setTimeout(() => {
          press = undefined;
          origin = undefined;
          pick(target);
        }, LONG_PRESS_MS);
      };

      const onMove = (event: PointerEvent) => {
        if (!origin) return;
        if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > MOVE_TOLERANCE) cancel();
      };

      const node = containerRef.current;
      node?.addEventListener("pointerdown", onDown);
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", cancel, true);
      window.addEventListener("pointercancel", cancel, true);
      window.addEventListener("scroll", cancel, true);
      return () => {
        cancel();
        node?.removeEventListener("pointerdown", onDown);
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", cancel, true);
        window.removeEventListener("pointercancel", cancel, true);
        window.removeEventListener("scroll", cancel, true);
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

  /** 收起操作条，同时收掉浏览器里的选区和长按的高亮。 */
  const dismiss = useCallback(() => {
    setPending(undefined);
    window.getSelection()?.removeAllRanges();
    clearMarks();
  }, []);

  return { pending, dismiss };
}
