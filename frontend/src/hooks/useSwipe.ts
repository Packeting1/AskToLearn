import { type RefObject, useEffect, useRef } from "react";

import {
  type SwipeDirection,
  type SwipePoint,
  SWIPE_RULES,
  dragOffset,
  isHorizontalIntent,
  isSwipeBlocked,
  judgeSwipe,
} from "../lib/swipe";
import "../styles/swipe.css";

export type SwipeSide = Exclude<SwipeDirection, "none">;

export interface SwipeOptions {
  /** `left`：手指向左划，翻到下一页；`right`：回上一页。 */
  onSwipe: (direction: SwipeSide) => void;
  enabled?: boolean;
  /** 起点落在这里就不当翻页（除了内置的输入框、代码块、公式、横向滚动容器）。 */
  ignore?: (target: EventTarget | null) => boolean;
  /** 这个方向翻得动吗；翻不动（第一页往右、最后一页往左）就不跟手、不触发。 */
  canSwipe?: (direction: SwipeSide) => boolean;
}

/** 离场动画的时长要和样式里 `[data-swipe-settle]` 的 --dur-press 一致。 */
const SETTLE_MS = 120;
/** 离场时多滑出去这么远，同时淡出。 */
const EXIT_PX = 40;
/** 划完那一下别让指尖落点的按钮收到 click（选项一点就交卷）。 */
const CLICK_GUARD_MS = 400;
/** 最多留这么多个采样点：判定看最远的位置和最后 120ms 的速度。 */
const MAX_SAMPLES = 20;

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * 在元素上识别触屏的左右划：纵向滚动不受影响，横着划时页面跟手位移，
 * 松手判成翻页就先向外滑出再回调，没过阈值就弹回。位移直接写元素的 transform / opacity：
 * CSS 变量会继承，改一次就让整棵子树重算样式，内容越多跟手越慢。
 */
export function useSwipe(ref: RefObject<HTMLElement | null>, options: SwipeOptions): void {
  const latest = useRef(options);
  const attached = useRef<{ element: HTMLElement; detach: () => void }>(undefined);

  useEffect(() => {
    latest.current = options;
  });

  // 每次渲染都看一眼：被手势挂着的元素换掉（按 key 重挂）后要重新接上。
  useEffect(() => {
    const element = ref.current;
    if (attached.current?.element === element) return;
    attached.current?.detach();
    attached.current = element ? { element, detach: attach(element, latest) } : undefined;
  });

  useEffect(
    () => () => {
      attached.current?.detach();
      attached.current = undefined;
    },
    [],
  );
}

function attach(element: HTMLElement, latest: RefObject<SwipeOptions>): () => void {
  const previousTouchAction = element.style.touchAction;
  element.style.touchAction = "pan-y";

  let pointerId: number | undefined;
  let samples: SwipePoint[] = [];
  /** 手指一横过来就锁住方向：之后纵向漂移、末端回弹都不再改变判断。 */
  let locked: SwipeSide | undefined;
  let multi = false;
  let dragging = false;
  let frame = 0;
  let offset = 0;
  let timer: number | undefined;
  /** 手势开始前元素自己的内联样式：结束时原样还回去，不能把调用方的 transform / opacity 删掉。 */
  let original: { transform: string; opacity: string } | undefined;

  const timestamp = (event: PointerEvent) => event.timeStamp || performance.now();

  function paint() {
    frame = 0;
    element.style.transform = `translate3d(${offset}px, 0, 0)`;
    element.style.opacity = String(Math.max(0.5, 1 - Math.abs(offset) / 200));
  }

  function rememberStyle() {
    original ??= { transform: element.style.transform, opacity: element.style.opacity };
  }

  function restoreStyle() {
    if (!original) return;
    element.style.transform = original.transform;
    element.style.opacity = original.opacity;
    original = undefined;
  }

  function clearVisual() {
    window.cancelAnimationFrame(frame);
    frame = 0;
    dragging = false;
    locked = undefined;
    element.removeAttribute("data-swiping");
    element.removeAttribute("data-swipe-settle");
    restoreStyle();
  }

  function settle(x: number, opacity: number, done: () => void) {
    window.cancelAnimationFrame(frame);
    frame = 0;
    element.setAttribute("data-swiping", "");
    element.setAttribute("data-swipe-settle", "");
    element.style.transform = `translate3d(${x}px, 0, 0)`;
    element.style.opacity = String(opacity);
    timer = window.setTimeout(() => {
      timer = undefined;
      clearVisual();
      done();
    }, SETTLE_MS);
  }

  function swallowClick() {
    const block = (event: Event) => {
      event.stopPropagation();
      event.preventDefault();
    };
    window.addEventListener("click", block, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", block, { capture: true }), CLICK_GUARD_MS);
  }

  function stopTracking() {
    pointerId = undefined;
    samples = [];
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
  }

  function onDown(event: PointerEvent) {
    if (event.pointerType !== "touch") return;
    const options = latest.current;
    if (options.enabled === false) return;
    if (pointerId !== undefined) {
      // 第二根手指：这是缩放或双指滚动，不是翻页。
      multi = true;
      if (dragging) settle(0, 1, () => undefined);
      return;
    }
    if (timer !== undefined) return;
    if (isSwipeBlocked(event.target, element) || options.ignore?.(event.target)) return;
    pointerId = event.pointerId;
    multi = false;
    locked = undefined;
    samples = [{ x: event.clientX, y: event.clientY, t: timestamp(event) }];
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  function onMove(event: PointerEvent) {
    if (event.pointerId !== pointerId || multi) return;
    const first = samples[0];
    const point = { x: event.clientX, y: event.clientY, t: timestamp(event) };
    samples.push(point);
    if (samples.length > MAX_SAMPLES) samples.shift();
    const dx = point.x - first.x;
    const dy = point.y - first.y;
    if (!dragging) {
      if (reducedMotion() || !isHorizontalIntent(dx, dy)) return;
      const side: SwipeSide = dx < 0 ? "left" : "right";
      if (latest.current.canSwipe && !latest.current.canSwipe(side)) return;
      locked = side;
      dragging = true;
      rememberStyle();
      element.setAttribute("data-swiping", "");
    }
    offset = dragOffset(dx);
    if (frame === 0) frame = window.requestAnimationFrame(paint);
  }

  /**
   * 横向意图一成立就拦掉原生滚动：`touch-action: pan-y` 已经让浏览器开始纵向滚动后，
   * 手指斜一点页面就会跟着上下走，看起来像「左滑被判成了下滑」。
   */
  function onTouchMove(event: TouchEvent) {
    if (!dragging) return;
    if (event.cancelable) event.preventDefault();
  }

  function onUp(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    const last = { x: event.clientX, y: event.clientY, t: timestamp(event) };
    const track = [...samples, last];
    const wasMulti = multi;
    const wasDragging = dragging;
    const side = locked;
    stopTracking();
    const direction = judgeSwipe(track, wasMulti ? 2 : 1, SWIPE_RULES, wasMulti ? undefined : side);
    const options = latest.current;
    if (direction === "none" || (options.canSwipe && !options.canSwipe(direction))) {
      if (wasDragging) settle(0, 1, () => undefined);
      return;
    }
    swallowClick();
    if (reducedMotion()) {
      clearVisual();
      options.onSwipe(direction);
      return;
    }
    settle(direction === "left" ? -EXIT_PX : EXIT_PX, 0, () => latest.current.onSwipe(direction));
  }

  function onCancel(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    const wasDragging = dragging;
    stopTracking();
    if (wasDragging) settle(0, 1, () => undefined);
  }

  element.addEventListener("pointerdown", onDown);
  element.addEventListener("touchmove", onTouchMove, { passive: false });
  return () => {
    element.removeEventListener("pointerdown", onDown);
    element.removeEventListener("touchmove", onTouchMove);
    stopTracking();
    window.clearTimeout(timer);
    clearVisual();
    element.style.touchAction = previousTouchAction;
  };
}
