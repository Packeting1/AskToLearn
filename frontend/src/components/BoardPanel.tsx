import {
  ClearOutlined,
  CloseOutlined,
  DropboxOutlined,
  ScissorOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { Button, Flex, Popconfirm, Segmented, Tooltip, Typography } from "antd";
import { useEffect, useRef, useState } from "react";

import {
  type BoardPoint,
  type BoardRect,
  type BoardTool,
  PEN_WIDTH,
  type Stroke,
  boardImage,
  clampPoint,
  eraseStrokes,
  normalizeRect,
  renderStrokes,
} from "../lib/board";
import type { ConversationSummary } from "../lib/history";

interface BoardPanelProps {
  strokes: Stroke[];
  /** 这块画板开出来的子会话，列在底部，随时能点开。 */
  sessions: ConversationSummary[];
  onOpenChild: (id: string) => void;
  onStrokes: (strokes: Stroke[]) => void;
  /** 清空画板，连用它开的子会话一起删。 */
  onClear: () => void;
  /** 拿框选的那一块开子会话。 */
  onAskBoard: (file: File) => void;
  onClose: () => void;
}

const TOOLS = [
  { value: "pen", label: "写字" },
  { value: "eraser", label: "橡皮" },
  { value: "select", label: "框选" },
];

/** iPadOS 备忘录那样的侧滑画板：随手写写画画，能整块或框选一块发给模型。 */
export function BoardPanel({
  strokes,
  sessions,
  onOpenChild,
  onStrokes,
  onClear,
  onAskBoard,
  onClose,
}: BoardPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [tool, setTool] = useState<BoardTool>("pen");
  const [draft, setDraft] = useState<Stroke>();
  // 正在画的这一笔同时放在 ref 里：一笔的 down/move/up 可能在同一个事件循环里处理完，
  // 那时读 state 还是旧值，读 ref 才拿得到刚画的点。
  const draftRef = useRef<Stroke | undefined>(undefined);
  const [selection, setSelection] = useState<BoardRect>();
  const drawing = useRef(false);
  const erasing = useRef(false);
  const selectionStart = useRef<BoardPoint | undefined>(undefined);
  /** 用过触控笔之后，手指（手掌）碰到画板不再落笔，跟备忘录的"只用 Apple Pencil 绘画"一样。 */
  const penSeen = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  // 画布按设备像素比放大，字迹才不会糊。改 width / height 会清空并重新分配画布，
  // 所以只在尺寸变了的时候改，落笔时的重画不碰它。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0 || size.height === 0) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
  }, [size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0 || size.height === 0) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    renderStrokes(context, draft ? [...strokes, draft] : strokes, {
      pixelWidth: canvas.width,
      pixelHeight: canvas.height,
    });
    if (selection) {
      context.save();
      context.setLineDash([6, 4]);
      context.strokeStyle = "#1677ff";
      context.lineWidth = 1.5;
      context.strokeRect(
        selection.x * canvas.width,
        selection.y * canvas.height,
        selection.width * canvas.width,
        selection.height * canvas.height,
      );
      context.restore();
    }
  }, [draft, selection, size, strokes]);

  function pointAt(canvas: HTMLCanvasElement, clientX: number, clientY: number): BoardPoint {
    const rect = canvas.getBoundingClientRect();
    return clampPoint({
      x: (clientX - rect.left) / rect.width,
      y: (clientY - rect.top) / rect.height,
    });
  }

  function pointOf(event: React.PointerEvent<HTMLCanvasElement>): BoardPoint {
    return pointAt(event.currentTarget, event.clientX, event.clientY);
  }

  /** 手掌误触：已经用过笔，又来了一个手指的指针。 */
  function palm(event: React.PointerEvent<HTMLCanvasElement>): boolean {
    if (event.pointerType === "pen") penSeen.current = true;
    return event.pointerType === "touch" && penSeen.current;
  }

  function handleDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (palm(event)) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 有些环境（老 Safari、合成的指针事件）拿不到指针捕获，不影响按坐标画。
    }
    const point = pointOf(event);
    if (tool === "select") {
      selectionStart.current = point;
      setSelection(undefined);
      return;
    }
    if (tool === "eraser") {
      erasing.current = true;
      onStrokes(eraseStrokes(strokes, point));
      return;
    }
    drawing.current = true;
    const stroke: Stroke = { width: PEN_WIDTH, points: [point] };
    draftRef.current = stroke;
    setDraft(stroke);
  }

  function handleMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current && !erasing.current && !selectionStart.current) return;
    if (palm(event)) return;
    const point = pointOf(event);
    if (erasing.current) {
      const next = eraseStrokes(strokes, point);
      if (next.length !== strokes.length) onStrokes(next);
      return;
    }
    if (selectionStart.current) {
      setSelection(normalizeRect(selectionStart.current, point));
      return;
    }
    const current = draftRef.current;
    if (!current) return;
    // 触控笔每秒上报 240 个点，浏览器默认合并成每帧一个，笔迹会有棱角；把被合并的点也捡回来。
    const canvas = event.currentTarget;
    const raw = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const points = (raw.length > 0 ? raw : [event.nativeEvent]).map((item) =>
      pointAt(canvas, item.clientX, item.clientY),
    );
    let last = current.points[current.points.length - 1];
    const added: BoardPoint[] = [];
    for (const next of points) {
      if (last && Math.hypot(next.x - last.x, next.y - last.y) < 0.002) continue;
      added.push(next);
      last = next;
    }
    if (added.length === 0) return;
    const next = { ...current, points: [...current.points, ...added] };
    draftRef.current = next;
    setDraft(next);
  }

  function handleUp(event: React.PointerEvent<HTMLCanvasElement>) {
    if (palm(event)) return;
    if (erasing.current) {
      erasing.current = false;
      return;
    }
    if (selectionStart.current) {
      const rect = normalizeRect(selectionStart.current, pointOf(event));
      selectionStart.current = undefined;
      // 手一抖点一下就留个框，太小了直接丢掉。
      setSelection(rect.width * rect.height < 0.002 ? undefined : rect);
      return;
    }
    if (!drawing.current) return;
    drawing.current = false;
    const stroke = draftRef.current;
    draftRef.current = undefined;
    setDraft(undefined);
    if (stroke) onStrokes([...strokes, stroke]);
  }

  async function askSelection() {
    if (!selection) return;
    const file = await boardImage(strokes, { rect: selection });
    if (!file) return;
    setSelection(undefined);
    onAskBoard(file);
  }

  return (
    <section className="board-panel" role="dialog" aria-label="画板">
      <header className="board-head">
        <Typography.Text strong>画板</Typography.Text>
        <Segmented
          size="small"
          value={tool}
          options={TOOLS}
          onChange={(value) => {
            setTool(value as BoardTool);
            if (value !== "select") setSelection(undefined);
          }}
        />
        <Flex gap={2}>
          <Tooltip title="撤销上一笔">
            <Button
              type="text"
              size="small"
              aria-label="撤销"
              icon={<UndoOutlined />}
              disabled={strokes.length === 0}
              onClick={() => onStrokes(strokes.slice(0, -1))}
            />
          </Tooltip>
          <Popconfirm
            title="清空画板？"
            description="用这块画板开的子会话会一起删掉。"
            okText="清空"
            okButtonProps={{ danger: true }}
            cancelText="算了"
            onConfirm={onClear}
          >
            <Tooltip title="清空画板">
              <Button
                type="text"
                size="small"
                aria-label="清空画板"
                icon={<ClearOutlined />}
                disabled={strokes.length === 0}
              />
            </Tooltip>
          </Popconfirm>
          <Tooltip title="收起画板">
            <Button
              type="text"
              size="small"
              aria-label="收起画板"
              icon={<CloseOutlined />}
              onClick={onClose}
            />
          </Tooltip>
        </Flex>
      </header>

      <div className="board-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="board-canvas"
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={handleUp}
          onPointerCancel={handleUp}
        />
        {strokes.length === 0 && !draft && (
          <p className="board-empty">在这儿随手写、画。写完了回输入框按「画板」发给模型。</p>
        )}
      </div>

      <footer className="board-foot">
        {selection ? (
          <Flex align="center" gap={8} className="board-selection">
            <ScissorOutlined />
            <span>用框选的这块开子会话</span>
            <Button size="small" type="primary" onClick={() => void askSelection()}>
              就用这块
            </Button>
            <Button size="small" type="text" onClick={() => setSelection(undefined)}>
              取消
            </Button>
          </Flex>
        ) : sessions.length > 0 ? (
          <Flex align="center" gap={6} wrap className="board-sessions">
            <DropboxOutlined />
            {sessions.map((session) => (
              <Button key={session.id} size="small" onClick={() => onOpenChild(session.id)}>
                顺便一提 · {session.turns ?? 0}
              </Button>
            ))}
          </Flex>
        ) : (
          <Typography.Text type="secondary" className="board-tip">
            框选一块可以单独开个子会话，只聊这块内容。
          </Typography.Text>
        )}
      </footer>
    </section>
  );
}
