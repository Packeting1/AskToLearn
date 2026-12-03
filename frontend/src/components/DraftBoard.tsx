import {
  ClearOutlined,
  CloseOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { Button } from "antd";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";

import { useStylusGuard } from "../hooks/useStylusGuard";
import { INK_WIDTH, type BoardStroke, drawStrokes } from "../lib/ink";

import "../styles/draft-board.css";

interface DraftBoardProps {
  /** 顶部写清楚这是哪份卷 / 哪道题的草稿。 */
  title: string;
  /** 上次收起草稿时留下的笔迹；重新打开接着写。 */
  strokes: BoardStroke[];
  onChange: (strokes: BoardStroke[]) => void;
  onClose: () => void;
}

/** 真题练习和试卷页的草稿纸：全屏白纸，笔迹留在面板里，翻页和换题都不丢。 */
export function DraftBoard({ title, strokes, onChange, onClose }: DraftBoardProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useStylusGuard(canvas);
  const ink = useRef<BoardStroke[]>(strokes);
  const drawing = useRef<BoardStroke | null>(null);
  const drawingPointer = useRef<number | null>(null);
  const pressedAt = useRef(0);
  const [count, setCount] = useState(strokes.length);
  // 默认半屏：题目还露在上面，边看题边算；要写大块推导再展开全屏。
  const [full, setFull] = useState(false);

  const commit = useCallback(() => {
    setCount(ink.current.length);
    onChange(ink.current);
  }, [onChange]);

  const resize = useCallback(() => {
    const element = canvas.current;
    if (!element) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(element.clientWidth * ratio));
    const height = Math.max(1, Math.round(element.clientHeight * ratio));
    if (element.width === width && element.height === height) return;
    element.width = width;
    element.height = height;
    drawStrokes(element, ink.current);
  }, []);

  useEffect(() => {
    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.current) observer.observe(canvas.current);
    window.addEventListener("resize", resize);
    // 抽屉自己也听 Esc：这里截下来，免得一次关掉两层。
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [resize, onClose]);

  function pointAt(event: ReactPointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function finishStroke() {
    if (drawing.current) ink.current.push(drawing.current);
    drawing.current = null;
    drawingPointer.current = null;
    commit();
  }

  function onDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    // 第二根手指 / 手掌落下时不接管这一笔，否则笔迹会跳到新指针的位置。
    // 同一个指针 id 再落下是上一笔的抬笔丢了，照旧先把它收下。
    if (drawingPointer.current !== null && drawingPointer.current !== event.pointerId) return;
    // Pencil 离屏再落下时上一笔可能还没收到 pointerup；先收下，晚到的抬笔不能结束新笔。
    finishStroke();
    drawingPointer.current = event.pointerId;
    pressedAt.current = event.timeStamp;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 没有指针捕获时只能画到指针离开画布为止，不影响正常落笔。
    }
    drawing.current = { points: [pointAt(event)] };
    const context = canvas.current?.getContext("2d");
    const start = drawing.current.points[0];
    if (context && start) {
      context.strokeStyle = "#1c1c1e";
      context.lineWidth = INK_WIDTH;
      context.lineCap = "round";
      context.beginPath();
      context.moveTo(start.x, start.y);
      context.lineTo(start.x + 0.01, start.y);
      context.stroke();
    }
  }

  function onMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.pointerId !== drawingPointer.current) return;
    const stroke = drawing.current;
    if (!stroke) return;
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const previous = stroke.points[stroke.points.length - 1];
    const next = pointAt(event);
    stroke.points.push(next);
    if (!previous) return;
    context.strokeStyle = "#1c1c1e";
    context.lineWidth = INK_WIDTH;
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(previous.x, previous.y);
    context.lineTo(next.x, next.y);
    context.stroke();
  }

  function onUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.pointerId !== drawingPointer.current || event.timeStamp < pressedAt.current) return;
    finishStroke();
  }

  /** 系统手势 / 掌压打断了这一笔：丢掉半笔，不要当成正常抬笔存下来。 */
  function onCancel(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.pointerId !== drawingPointer.current) return;
    drawing.current = null;
    drawingPointer.current = null;
    if (canvas.current) drawStrokes(canvas.current, ink.current);
  }

  function undo() {
    ink.current.pop();
    commit();
    if (canvas.current) drawStrokes(canvas.current, ink.current);
  }

  function clear() {
    ink.current = [];
    commit();
    if (canvas.current) drawStrokes(canvas.current, []);
  }

  return createPortal(
    <section
      className={`draft-board${full ? " is-full" : ""}`}
      role="dialog"
      aria-modal={full || undefined}
      aria-label="草稿画板"
    >
      <header className="draft-board-top">
        <strong>{title}</strong>
        <div className="draft-board-actions">
          <Button icon={<UndoOutlined />} disabled={count === 0} onClick={undo}>
            撤销
          </Button>
          <Button icon={<ClearOutlined />} disabled={count === 0} onClick={clear}>
            清空
          </Button>
          <Button
            icon={full ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            aria-label={full ? "缩回半屏" : "展开全屏"}
            onClick={() => setFull(!full)}
          >
            {full ? "半屏" : "全屏"}
          </Button>
          <Button type="primary" icon={<CloseOutlined />} onClick={onClose}>
            收起
          </Button>
        </div>
      </header>
      <canvas
        ref={canvas}
        className="draft-board-canvas"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
        onLostPointerCapture={onUp}
      />
      <p className="draft-board-note">草稿只用来算题，不会发给模型；笔迹在这台设备上留到关掉应用为止。</p>
    </section>,
    document.body,
  );
}
