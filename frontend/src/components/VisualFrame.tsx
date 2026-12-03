import { ExpandOutlined, ReloadOutlined, ZoomInOutlined, ZoomOutOutlined } from "@ant-design/icons";
import { Button, Modal } from "antd";
import { memo, useEffect, useRef, useState } from "react";

import { useIsDark } from "../hooks/useDarkMode";
import {
  buildVisualDoc,
  clampVisualHeight,
  isRenderableVisual,
  readVisualMessage,
  themeMessage,
} from "../lib/visualDoc";
import { LoadingInline } from "./Loading";
import {
  INITIAL_VISUAL_ZOOM,
  ZOOM_STEP,
  type PinchSample,
  type VisualFocus,
  type VisualSize,
  type VisualZoom,
  applyPinch,
  clampPan,
  isZoomed,
  panBy,
  pinchSample,
  resetZoom,
  toggleZoomAt,
  zoomAt,
  zoomBy,
  zoomPercent,
  zoomTransform,
} from "../lib/visualZoom";
import "./VisualFrame.css";

/** 沙箱页没在这个时间内报“加载完成”，就当它没能加载（死循环、被浏览器拦下都算）。 */
const HEARTBEAT_MS = 3000;
const ZERO_SIZE: VisualSize = { width: 0, height: 0 };

type Status = "loading" | "ready" | "failed";

interface SandboxProps {
  html: string;
  title: string;
  height: number | string;
  /** 缩放模式下由手势层接管指针，iframe 不再收点击和拖动。 */
  interactive: boolean;
  /** 把加载状态交给外层，占位层才能画在会随缩放变形的内容外面。 */
  onStatus?: (status: Status) => void;
}

/**
 * 一个沙箱 iframe 加它的健康检查。srcdoc 只在挂载时按当时的主题拼一次；
 * 之后换主题走 postMessage 改 CSS 变量，不重建 iframe，图形里拖到一半的滑块、播到一半的动画都不丢。
 */
const Sandbox = memo(function Sandbox({
  html,
  title,
  height,
  interactive,
  onStatus,
}: SandboxProps) {
  const dark = useIsDark();
  const theme = dark ? "dark" : "light";
  const [doc] = useState(() => buildVisualDoc(html, theme));
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<Status>("loading");
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setStatus((now) => (now === "loading" ? "failed" : now)),
      HEARTBEAT_MS,
    );
    // 沙箱页的 origin 是 "null"，所有沙箱页都一样，没法靠 origin 区分；认窗口对象就够了。
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const kind = readVisualMessage(event.data);
      if (kind === "ready") {
        window.clearTimeout(timer);
        setStatus((now) => (now === "loading" ? "ready" : now));
      } else if (kind === "error") {
        setStatus("failed");
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
  }, [attempt]);

  useEffect(() => {
    onStatus?.(status);
  }, [onStatus, status]);

  useEffect(() => {
    // 目标 origin 只能写 "*"（不透明 origin 没有可指定的值）；发的只是配色。
    if (status === "ready") frameRef.current?.contentWindow?.postMessage(themeMessage(theme), "*");
  }, [theme, status]);

  if (status === "failed") {
    return (
      <div className="visual-failed" role="alert" style={{ height }}>
        <span>图形没能加载</span>
        <Button
          size="small"
          onClick={() => {
            setStatus("loading");
            setAttempt((n) => n + 1);
          }}
        >
          重试
        </Button>
      </div>
    );
  }

  return (
    <iframe
      key={attempt}
      ref={frameRef}
      className="visual-frame"
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={doc}
      // 缩放模式下把手势让给上面那层透明层；退出缩放模式就还回来，点击、拖动、输入照常。
      style={{ height, colorScheme: theme, pointerEvents: interactive ? undefined : "none" }}
    />
  );
});

interface ViewerProps {
  html: string;
  title: string;
  height: number | string;
  /** 放大弹窗是“看图”，默认就进缩放模式；卡片默认交互，点工具栏的「缩放」才切。 */
  defaultZoomMode?: boolean;
}

/**
 * 沙箱 + 内部缩放 / 平移。
 *
 * 两级模式解决「iframe 里的指针事件不会冒泡到父页」这件事：
 * - 交互模式：iframe 正常收事件，工具栏的 + / − / 重置只有按钮这一条路（缩放不打断图形里的操作）；
 * - 缩放模式：iframe 上面盖一层透明层并 `pointer-events: none` 关掉 iframe 自己，
 *   单指拖动平移、双指捏合缩放、触控板捏合缩放、双击放大 / 复位。
 *
 * 只改外层的 `transform`：iframe 的宽度、高度和 srcdoc 都不动，内容不重排、不重新加载。
 * 全局页面缩放不动（`index.html` 的 `maximum-scale=1` 是有意的）。
 */
const VisualViewer = memo(function VisualViewer({
  html,
  title,
  height,
  defaultZoomMode = false,
}: ViewerProps) {
  const [zoomMode, setZoomMode] = useState(defaultZoomMode);
  const [zoom, setZoom] = useState<VisualZoom>(INITIAL_VISUAL_ZOOM);
  const [size, setSize] = useState<VisualSize>(ZERO_SIZE);
  const [sandboxStatus, setSandboxStatus] = useState<Status>("loading");
  const stageRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<HTMLDivElement>(null);
  /** 按下的指针，坐标相对容器中心。 */
  const pointers = useRef(new Map<number, VisualFocus>());
  /** 两指上一次的距离和中点；第二根手指落下时重置，免得跳一下。 */
  const pinch = useRef<PinchSample | null>(null);
  /** 这一次手势开始时容器的位置和大小：拖动过程中被缩放 / 滚动了也不跟着漂。 */
  const rectRef = useRef<DOMRect | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const next = { width: rect.width, height: rect.height };
      setSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // 容器变小后原来的位移可能把内容拖丢了：重新夹回边界（居中时就是 0）。
  useEffect(() => {
    setZoom((now) => clampPan(now, size));
  }, [size]);

  // 换了图形（html 变了）：缩放和位移归零，模式保留；新的 iframe 重新等心跳。
  useEffect(() => {
    pointers.current.clear();
    pinch.current = null;
    rectRef.current = null;
    setSandboxStatus("loading");
    setZoom(INITIAL_VISUAL_ZOOM);
  }, [html]);

  /** 事件坐标换算成「相对容器中心」。 */
  const focusOf = (event: { clientX: number; clientY: number }, rect: DOMRect): VisualFocus => ({
    x: event.clientX - rect.left - rect.width / 2,
    y: event.clientY - rect.top - rect.height / 2,
  });

  const sizeOf = (rect: DOMRect): VisualSize => ({ width: rect.width, height: rect.height });

  const resetPointers = () => {
    pointers.current.clear();
    pinch.current = null;
    rectRef.current = null;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // 不 preventDefault：取消 pointerdown 会连带取消兼容的 mouse / click / dblclick，
    // 双击放大就没了。手势靠这一层的 `touch-action: none` + `user-select: none` 挡住。
    const layer = event.currentTarget;
    const rect = layer.getBoundingClientRect();
    rectRef.current = rect;
    layer.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, focusOf(event, rect));
    // 第二根手指刚落下的这一帧不该产生缩放：以现在的两指距离为基准。
    pinch.current = pinchOf(pointers.current);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const rect = rectRef.current ?? event.currentTarget.getBoundingClientRect();
    const next = focusOf(event, rect);
    pointers.current.set(event.pointerId, next);
    if (pointers.current.size >= 2) {
      const samples = pinchOf(pointers.current);
      const previous = pinch.current;
      pinch.current = samples;
      if (previous && samples) setZoom((now) => applyPinch(now, previous, samples, sizeOf(rect)));
      return;
    }
    const dx = next.x - before.x;
    const dy = next.y - before.y;
    if (dx === 0 && dy === 0) return;
    setZoom((now) => panBy(now, dx, dy, sizeOf(rect)));
  };

  const onPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    pinch.current = null;
    if (pointers.current.size === 0) rectRef.current = null;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // 指针早就没了（pointercancel）：释放失败不用管。
    }
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setZoom((now) => toggleZoomAt(now, sizeOf(rect), focusOf(event, rect)));
  };

  // 触控板捏合在浏览器里是「带 ctrl 的 wheel」；普通滚动不拦，页面照常滚。
  useEffect(() => {
    const layer = zoomMode ? gestureRef.current : null;
    if (!layer) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = layer.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.002);
      setZoom((now) => zoomBy(now, factor, sizeOf(rect), focusOf(event, rect)));
    };
    layer.addEventListener("wheel", onWheel, { passive: false });
    return () => layer.removeEventListener("wheel", onWheel);
  }, [zoomMode]);

  const toggleMode = () => {
    resetPointers();
    setZoomMode((now) => !now);
  };

  return (
    <>
      <div className="visual-tools">
        <Button
          size="small"
          type="text"
          className={zoomMode ? "visual-tool is-on" : "visual-tool"}
          aria-pressed={zoomMode}
          aria-label={zoomMode ? "切换到交互模式" : "切换到缩放模式"}
          onClick={toggleMode}
        >
          {zoomMode ? "交互" : "缩放"}
        </Button>
        <div className="visual-zoom">
          <Button
            size="small"
            type="text"
            icon={<ZoomOutOutlined />}
            aria-label="缩小图形"
            disabled={!isZoomed(zoom)}
            onClick={() => setZoom((now) => zoomAt(now, now.scale / ZOOM_STEP, size))}
          />
          <span className="visual-zoom-value">{zoomPercent(zoom)}%</span>
          <Button
            size="small"
            type="text"
            icon={<ZoomInOutlined />}
            aria-label="放大图形"
            onClick={() => setZoom((now) => zoomAt(now, now.scale * ZOOM_STEP, size))}
          />
          <Button
            size="small"
            type="text"
            icon={<ReloadOutlined />}
            aria-label="重置缩放"
            disabled={!isZoomed(zoom)}
            onClick={() => setZoom(resetZoom())}
          />
        </div>
      </div>
      <div className="visual-stage" ref={stageRef} style={{ height }}>
        <div className="visual-content" style={{ transform: zoomTransform(zoom) }}>
          <Sandbox
            key={html}
            html={html}
            title={title}
            height={height}
            interactive={!zoomMode}
            onStatus={setSandboxStatus}
          />
        </div>
        {sandboxStatus === "loading" && (
          <div className="visual-loading">
            <LoadingInline>正在加载图形</LoadingInline>
          </div>
        )}
        {zoomMode && (
          <div
            ref={gestureRef}
            className="visual-gesture"
            aria-hidden="true"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onLostPointerCapture={onPointerEnd}
            onDoubleClick={onDoubleClick}
          />
        )}
      </div>
    </>
  );
});

/** 两根（或更多，只取前两根）手指的距离和中点；坐标已经是相对容器中心的。 */
function pinchOf(points: Map<number, VisualFocus>): PinchSample | null {
  const [a, b] = [...points.values()];
  if (!a || !b) return null;
  return pinchSample(a, b);
}

interface VisualFrameProps {
  title: string;
  html: string;
  /** 200 到 600，越界会夹紧。 */
  height: number;
}

/** 把模型用 show_visual 给出的 HTML 放进沙箱 iframe 里显示，附缩放和“放大”。 */
export const VisualFrame = memo(function VisualFrame({ title, html, height }: VisualFrameProps) {
  const [zoomed, setZoomed] = useState(false);
  const zoomRef = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  const valid = isRenderableVisual(html);
  const cardHeight = clampVisualHeight(height);

  return (
    <figure className="visual-card">
      <figcaption className="visual-head">
        <span className="visual-title" title={title}>
          {title}
        </span>
        {valid && (
          <Button
            ref={zoomRef}
            size="small"
            type="text"
            icon={<ExpandOutlined />}
            onClick={() => setZoomed(true)}
          >
            放大
          </Button>
        )}
      </figcaption>
      {valid ? (
        <VisualViewer html={html} title={title} height={cardHeight} />
      ) : (
        <p className="visual-invalid">图形内容无效</p>
      )}
      {valid && (
        <Modal
          open={zoomed}
          title={title}
          footer={null}
          centered
          destroyOnHidden
          width="96vw"
          className="visual-modal"
          styles={{ container: { background: "var(--panel)" }, body: { padding: 0 } }}
          onCancel={() => setZoomed(false)}
          // 点按钮在 Safari 里不一定让按钮获得焦点，antd 自己的还原会落空。
          afterClose={() => zoomRef.current?.focus()}
        >
          {/* 弹窗里是另一份沙箱和另一套缩放状态：关掉就销毁，再打开是 1 倍、缩放模式。 */}
          <VisualViewer defaultZoomMode html={html} title={title} height="80vh" />
        </Modal>
      )}
    </figure>
  );
});
