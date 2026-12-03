import { Button, Drawer } from "antd";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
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

/** 快速一甩也算关闭：距离不到三成，但手指已经甩起来了。 */
const FLING_VELOCITY = 0.55;
/** 自己播完滑出，再让 Drawer 真正 close；和 --dur-base 一致。 */
const DISMISS_MS = 240;
/** 和 --dur-fast 一致。 */
const SNAP_MS = 180;

/** 从底部升起的面板：手机和 iPad 上拇指够得着，比居中的小弹窗好点。内容多时在里面滚动。 */
export function BottomSheet({ open, onClose, title, actionLabel = "完成", onAction, children }: BottomSheetProps) {
  /** 用来从内容里找到 antd 画的那个 wrapper；Drawer 的 portal 不在组件树里，拿不到 ref。 */
  const anchor = useRef<HTMLSpanElement>(null);
  /** Drawer 的 portal 内容可能比本次 effect 晚一帧挂上，挂上了再绑手势。 */
  const [mounted, setMounted] = useState(false);
  const attachAnchor = useCallback((node: HTMLSpanElement | null) => {
    anchor.current = node;
    setMounted((current) => {
      const next = node !== null;
      return current === next ? current : next;
    });
  }, []);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || !mounted) return;
    const wrapper = anchor.current?.closest<HTMLElement>(".ant-drawer-content-wrapper");
    const header = wrapper?.querySelector<HTMLElement>(".ant-drawer-header");
    const mask = wrapper?.parentElement?.querySelector<HTMLElement>(".ant-drawer-mask");
    if (!wrapper || !header) return;

    // 上一次是拖下去关掉的：复用同一个 wrapper 时先把内联 transform / mask 透明度清掉。
    wrapper.style.transition = "";
    wrapper.style.transform = "";
    wrapper.removeAttribute("data-dragging");
    if (mask) {
      mask.style.transition = "";
      mask.style.opacity = "";
    }

    let pointer: number | undefined;
    let startY = 0;
    let startX = 0;
    let startOffset = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocity = 0;
    let snapTimer: number | undefined;
    let dismissTimer: number | undefined;
    /** 关闭动画已经交给 Drawer，cleanup 不要再把 transform 清掉（会闪回原位）。 */
    let dismissed = false;

    /** 回弹动画进行到一半时再按住：从当前可见位移接着拖，不要跳回 0。 */
    const visibleOffset = () => {
      if (typeof window.getComputedStyle !== "function") return 0;
      const transform = window.getComputedStyle(wrapper).transform;
      if (!transform || transform === "none") return 0;
      const matrix = /matrix\(([^)]+)\)/.exec(transform);
      if (matrix) return Number(matrix[1].split(",")[5]) || 0;
      const matrix3d = /matrix3d\(([^)]+)\)/.exec(transform);
      if (matrix3d) return Number(matrix3d[1].split(",")[13]) || 0;
      return 0;
    };

    const clearTimers = () => {
      if (snapTimer !== undefined) window.clearTimeout(snapTimer);
      if (dismissTimer !== undefined) window.clearTimeout(dismissTimer);
      snapTimer = undefined;
      dismissTimer = undefined;
    };

    const reset = () => {
      wrapper.style.transition = "";
      wrapper.style.transform = "";
      wrapper.removeAttribute("data-dragging");
      if (mask) {
        mask.style.transition = "";
        mask.style.opacity = "";
      }
    };

    const settle = (dismiss: boolean) => {
      const reduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduced) {
        reset();
        if (dismiss) closeRef.current();
        return;
      }
      if (!dismiss) {
        wrapper.style.transition = `transform var(--dur-fast) var(--ease-out)`;
        wrapper.style.transform = "translateY(0)";
        snapTimer = window.setTimeout(() => {
          snapTimer = undefined;
          reset();
        }, SNAP_MS);
        return;
      }
      wrapper.style.transition = `transform var(--dur-base) var(--ease-out)`;
      wrapper.style.transform = "translateY(100%)";
      if (mask) {
        mask.style.transition = `opacity var(--dur-base) var(--ease-out)`;
        mask.style.opacity = "0";
      }
      dismissed = true;
      // 面板先滑出去，遮罩跟着淡掉；走完再让 Drawer 真正关闭（它自己的退场已经不可见了）。
      dismissTimer = window.setTimeout(() => closeRef.current(), DISMISS_MS);
    };

    const onDown = (event: PointerEvent) => {
      if (pointer !== undefined) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      // 标题栏上的按钮、输入控件各管各的：不要把点和拖混在一起。
      if (target?.closest("button, a, input, textarea, select, label, [role='switch']")) return;
      // 正在回弹或滑出时也能伸手接住，从当前位移继续。
      clearTimers();
      dismissed = false;
      if (mask) {
        mask.style.transition = "";
        mask.style.opacity = "";
      }
      startOffset = Math.max(0, Math.min(wrapper.offsetHeight || window.innerHeight, visibleOffset()));
      pointer = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      lastY = startY;
      lastTime = event.timeStamp;
      velocity = 0;
      wrapper.dataset.dragging = "true";
      wrapper.style.transition = "none";
      try {
        header.setPointerCapture(event.pointerId);
      } catch {
        // 老 WebView 或合成事件拿不到指针捕获，不影响按坐标拖。
      }
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      const dy = event.clientY - startY;
      const dx = event.clientX - startX;
      // 横向为主的手势留给里面的胶囊横滑，不抢成收起。
      if (Math.abs(dx) > Math.abs(dy) * 1.2 && Math.abs(dx) > 8) {
        pointer = undefined;
        reset();
        return;
      }
      // 往下 1:1 跟手；在顶部继续往上拉给阻尼，像拉到头了，但不让整块升出屏幕。
      // 已经在回弹途中（startOffset > 0）时，往上拉是 1:1，手指能把它接回来。
      const height = wrapper.offsetHeight || window.innerHeight;
      const pull = dy < 0 && startOffset === 0 ? dy * 0.2 : dy;
      const offset = Math.max(-height * 0.12, Math.min(height, startOffset + pull));
      wrapper.style.transform = `translateY(${offset}px)`;
      const elapsed = event.timeStamp - lastTime;
      if (elapsed > 0) velocity = (event.clientY - lastY) / elapsed;
      lastY = event.clientY;
      lastTime = event.timeStamp;
      if (event.cancelable) event.preventDefault();
    };

    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== pointer) return;
      pointer = undefined;
      try {
        header.releasePointerCapture(event.pointerId);
      } catch {
        // 同上：没有捕获时没什么可释放的。
      }
      const height = wrapper.offsetHeight || window.innerHeight;
      const dy = event.clientY - startY;
      const pull = dy < 0 && startOffset === 0 ? dy * 0.2 : dy;
      const distance = Math.max(0, Math.min(height, startOffset + pull));
      // 只是点了一下标题栏：不要留下 180ms 的「正在拖」状态。
      if (distance === 0) {
        reset();
        return;
      }
      // 甩了一下又停住再松手不算甩动：速度只看松手前最近的移动。
      const flicked = event.timeStamp - lastTime < 100 && velocity > FLING_VELOCITY;
      const dismiss =
        event.type !== "pointercancel" && (distance > Math.max(120, height * 0.28) || flicked);
      settle(dismiss);
    };

    header.addEventListener("pointerdown", onDown);
    header.addEventListener("pointermove", onMove);
    header.addEventListener("pointerup", onUp);
    header.addEventListener("pointercancel", onUp);
    return () => {
      clearTimers();
      header.removeEventListener("pointerdown", onDown);
      header.removeEventListener("pointermove", onMove);
      header.removeEventListener("pointerup", onUp);
      header.removeEventListener("pointercancel", onUp);
      if (!dismissed) reset();
    };
  }, [open, mounted]);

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
      rootClassName="bottom-sheet-root"
      destroyOnHidden
    >
      {/* 只用来定位 wrapper，不参与界面和读屏。 */}
      <span ref={attachAnchor} hidden aria-hidden="true" />
      {children}
    </Drawer>
  );
}
