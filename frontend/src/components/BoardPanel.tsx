import {
  ClearOutlined,
  CloseOutlined,
  DropboxOutlined,
  RedoOutlined,
  ScissorOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { Button, Flex, Segmented, Tooltip, Typography } from "antd";
import { useEffect, useRef, useState } from "react";

import { useBoardHistory } from "../hooks/useBoardHistory";
import {
  type BoardPoint,
  type BoardRect,
  type BoardTool,
  PEN_WIDTH,
  type Stroke,
  type Vec,
  boardImage,
  clampPoint,
  drawStroke,
  eraseStrokes,
  inkPressure,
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
  /** 拿框选的那一块开子会话。 */
  onAskBoard: (file: File) => void;
  onClose: () => void;
}

const TOOLS = [
  { value: "pen", label: "写字" },
  { value: "eraser", label: "橡皮" },
  { value: "select", label: "框选" },
];

/** 两个采样点离得比这近（以画板宽度为单位）就当没动，免得手抖攒出一堆点。 */
const MIN_POINT_DISTANCE = 0.002;

/** iPadOS 备忘录那样的侧滑画板：随手写写画画，能整块或框选一块发给模型。 */
export function BoardPanel({
  strokes: savedStrokes,
  sessions,
  onOpenChild,
  onStrokes,
  onAskBoard,
  onClose,
}: BoardPanelProps) {
  const { strokes, canUndo, canRedo, commit, undo, redo } = useBoardHistory(
    savedStrokes,
    onStrokes,
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [tool, setTool] = useState<BoardTool>("pen");
  const [inking, setInking] = useState(false);
  // 正在画的这一笔只放在 ref 里，每个点直接接着画到画布上，不走 React 状态：
  // 一笔的 down/move/up 可能在同一个事件循环里处理完，读 state 会拿到旧值。
  const draft = useRef<Stroke | undefined>(undefined);
  /** draft 里已经定型、画到画布上的段数。 */
  const drawn = useRef(0);
  const [selection, setSelection] = useState<BoardRect>();
  const erasing = useRef(false);
  /** 这一次拖动是否已经擦掉过笔迹：第一笔记一个撤销点，之后并进去。 */
  const erased = useRef(false);
  const selectionStart = useRef<Vec | undefined>(undefined);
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
  // 所以只在尺寸变了的时候改；画完之后要重画，由下面的 effect 负责。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0 || size.height === 0) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
  }, [size]);

  // 全量重画只在笔迹整体变了（抬笔、撤销、擦除）或画布尺寸变了时发生；一笔画到一半只接着画新增的段。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0 || size.height === 0) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const view = { scale: canvas.width, x: 0, y: 0 };
    renderStrokes(context, strokes, view);
    if (draft.current) drawn.current = drawStroke(context, draft.current, view);
  }, [size, strokes]);

  /** 画板坐标：以宽度为单位，y 不超出画布当前的高度。 */
  function pointAt(canvas: HTMLCanvasElement, clientX: number, clientY: number): Vec {
    const rect = canvas.getBoundingClientRect();
    return clampPoint(
      { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.width },
      rect.height / rect.width,
    );
  }

  function heightOf(canvas: HTMLCanvasElement): number {
    return canvas.clientHeight / canvas.clientWidth;
  }

  /** 手掌误触：已经用过笔，又来了一个手指的指针。 */
  function palm(event: React.PointerEvent<HTMLCanvasElement>): boolean {
    if (event.pointerType === "pen") penSeen.current = true;
    return event.pointerType === "touch" && penSeen.current;
  }

  function erase(point: Vec) {
    const next = eraseStrokes(strokes, point);
    if (next.length === strokes.length) return;
    commit(next, erased.current);
    erased.current = true;
  }

  /** 把一笔新增的点接着画到画布上。 */
  function extend(canvas: HTMLCanvasElement, stroke: Stroke) {
    const context = canvas.getContext("2d");
    if (!context) return;
    drawn.current = drawStroke(context, stroke, { scale: canvas.width, x: 0, y: 0 }, drawn.current);
  }

  function handleDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (palm(event)) return;
    const canvas = event.currentTarget;
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // 有些环境（老 Safari、合成的指针事件）拿不到指针捕获，不影响按坐标画。
    }
    const point = pointAt(canvas, event.clientX, event.clientY);
    if (tool === "select") {
      selectionStart.current = point;
      setSelection(undefined);
      return;
    }
    if (tool === "eraser") {
      erasing.current = true;
      erased.current = false;
      erase(point);
      return;
    }
    const stroke: Stroke = {
      width: PEN_WIDTH,
      points: [{ ...point, p: inkPressure(event.pointerType, event.pressure) }],
    };
    draft.current = stroke;
    drawn.current = 0;
    setInking(true);
    extend(canvas, stroke);
  }

  function handleMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const current = draft.current;
    if (!current && !erasing.current && !selectionStart.current) return;
    if (palm(event)) return;
    const canvas = event.currentTarget;
    const point = pointAt(canvas, event.clientX, event.clientY);
    if (erasing.current) {
      erase(point);
      return;
    }
    if (selectionStart.current) {
      setSelection(normalizeRect(selectionStart.current, point, heightOf(canvas)));
      return;
    }
    if (!current) return;
    // 触控笔每秒上报 240 个点，浏览器默认合并成每帧一个，笔迹会有棱角；把被合并的点也捡回来。
    const raw = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const added: BoardPoint[] = [];
    let last = current.points[current.points.length - 1];
    for (const item of raw.length > 0 ? raw : [event.nativeEvent]) {
      const next = pointAt(canvas, item.clientX, item.clientY);
      if (Math.hypot(next.x - last.x, next.y - last.y) < MIN_POINT_DISTANCE) continue;
      last = { ...next, p: inkPressure(item.pointerType, item.pressure, last.p) };
      added.push(last);
    }
    if (added.length === 0) return;
    const stroke = { ...current, points: [...current.points, ...added] };
    draft.current = stroke;
    extend(canvas, stroke);
  }

  function handleUp(event: React.PointerEvent<HTMLCanvasElement>) {
    if (palm(event)) return;
    if (erasing.current) {
      erasing.current = false;
      return;
    }
    if (selectionStart.current) {
      const canvas = event.currentTarget;
      const rect = normalizeRect(
        selectionStart.current,
        pointAt(canvas, event.clientX, event.clientY),
        heightOf(canvas),
      );
      selectionStart.current = undefined;
      // 手一抖点一下就留个框，太小了直接丢掉。
      setSelection(rect.width * rect.height < 0.002 ? undefined : rect);
      return;
    }
    const stroke = draft.current;
    if (!stroke) return;
    draft.current = undefined;
    setInking(false);
    commit([...strokes, stroke]);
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
          <Tooltip title="撤销">
            <Button
              type="text"
              size="small"
              aria-label="撤销"
              icon={<UndoOutlined />}
              disabled={!canUndo}
              onClick={undo}
            />
          </Tooltip>
          <Tooltip title="重做">
            <Button
              type="text"
              size="small"
              aria-label="重做"
              icon={<RedoOutlined />}
              disabled={!canRedo}
              onClick={redo}
            />
          </Tooltip>
          <Tooltip title="清空画板（可撤销）">
            <Button
              type="text"
              size="small"
              aria-label="清空画板"
              icon={<ClearOutlined />}
              disabled={strokes.length === 0}
              onClick={() => commit([])}
            />
          </Tooltip>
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
        {selection && (
          <div
            className="board-select-box"
            style={{
              left: selection.x * size.width,
              top: selection.y * size.width,
              width: selection.width * size.width,
              height: selection.height * size.width,
            }}
          />
        )}
        {strokes.length === 0 && !inking && (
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
