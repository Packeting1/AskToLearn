import { ClearOutlined, CloseOutlined, UndoOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { useStylusGuard } from "../../hooks/useStylusGuard";
import { prepareImage } from "../../lib/images";
import { INK_WIDTH, type BoardStroke, drawStrokes } from "../../lib/ink";

interface BoardSnapshot {
  image: string;
  strokes: number;
  /** 打开到关掉的时长，不含导出图片的时间。 */
  ms: number;
}

interface ExamBoardProps {
  /** 打开画板时在看第几题。 */
  number: number;
  onClose: (snapshot: BoardSnapshot | null) => void;
}

/** 考场里随手算的草稿画板：白纸、可撤销，关掉时导出一张图交给观察。 */
export function ExamBoard({ number, onClose }: ExamBoardProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useStylusGuard(canvas);
  const strokes = useRef<BoardStroke[]>([]);
  const drawing = useRef<BoardStroke | null>(null);
  const drawingPointer = useRef<number | null>(null);
  const pressedAt = useRef(0);
  const started = useRef(0);
  const [count, setCount] = useState(0);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    started.current = performance.now();
  }, []);

  const resize = useCallback(() => {
    const element = canvas.current;
    if (!element) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(element.clientWidth * ratio));
    const height = Math.max(1, Math.round(element.clientHeight * ratio));
    if (element.width === width && element.height === height) return;
    element.width = width;
    element.height = height;
    drawStrokes(element, strokes.current);
  }, []);

  useEffect(() => {
    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.current) observer.observe(canvas.current);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [resize]);

  function pointAt(event: ReactPointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function finishStroke() {
    if (drawing.current) strokes.current.push(drawing.current);
    drawing.current = null;
    drawingPointer.current = null;
    setCount(strokes.current.length);
  }

  function onDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    // Pencil 很快离屏再落下时，旧的一笔可能还没收到 pointerup；先把半笔收下，
    // 之后晚到的 pointerup 也不能结束新的一笔（靠 pointerId 认）。
    finishStroke();
    drawingPointer.current = event.pointerId;
    pressedAt.current = event.timeStamp;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = { points: [pointAt(event)] };
    const context = canvas.current?.getContext("2d");
    if (context && drawing.current.points[0]) {
      const start = drawing.current.points[0];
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
    // 同 id 被复用时，晚到的旧抬笔时间戳比新落笔早，不能结束新笔。
    if (event.pointerId !== drawingPointer.current || event.timeStamp < pressedAt.current) return;
    finishStroke();
  }

  function undo() {
    strokes.current.pop();
    setCount(strokes.current.length);
    if (canvas.current) drawStrokes(canvas.current, strokes.current);
  }

  function clear() {
    strokes.current = [];
    setCount(0);
    if (canvas.current) drawStrokes(canvas.current, []);
  }

  async function close() {
    if (closing) return;
    const snapshotMs = Math.round(performance.now() - started.current);
    if (strokes.current.length === 0) {
      onClose(null);
      return;
    }
    setClosing(true);
    try {
      const element = canvas.current;
      const blob = await new Promise<Blob | null>((resolve) =>
        element ? element.toBlob(resolve, "image/png") : resolve(null),
      );
      if (!blob) {
        onClose(null);
        return;
      }
      const prepared = await prepareImage(new File([blob], "exam-board.png", { type: "image/png" }));
      onClose({ image: prepared.url, strokes: strokes.current.length, ms: snapshotMs });
    } catch {
      onClose(null);
    } finally {
      setClosing(false);
    }
  }

  return (
    <section className="exam-board" role="dialog" aria-modal="true" aria-label="草稿画板">
      <header className="exam-board-top">
        <strong>草稿画板</strong>
        <span className="exam-meta">第 {number} 题 · 草稿不会自动判分</span>
        <div className="exam-board-actions">
          <Button icon={<UndoOutlined />} disabled={count === 0} onClick={undo}>
            撤销
          </Button>
          <Button icon={<ClearOutlined />} disabled={count === 0} onClick={clear}>
            清空
          </Button>
          <Button type="primary" icon={<CloseOutlined />} loading={closing} onClick={() => void close()}>
            收起草稿
          </Button>
        </div>
      </header>
      <canvas
        ref={canvas}
        className="exam-board-canvas"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onLostPointerCapture={onUp}
      />
      <p className="bank-note exam-board-note">
        画布只用来打草稿；收起时会把这一屏的笔迹随作答一起交给成绩页的分析。
      </p>
    </section>
  );
}
