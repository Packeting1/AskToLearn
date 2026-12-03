import { DropboxOutlined, ScissorOutlined } from "@ant-design/icons";
import { Button, Flex } from "antd";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useBoardHistory } from "../hooks/useBoardHistory";
import { useBoardWatcher } from "../hooks/useBoardWatcher";
import { useStylusGuard } from "../hooks/useStylusGuard";
import { usePress } from "../hooks/usePress";
import { boardGlance } from "../lib/api";
import {
  type BoardRect,
  type BoardTool,
  type Stroke,
  type Vec,
  boardImage,
  boardSignature,
  clampPoint,
  drawStroke,
  inkBottom,
  renderStrokes,
} from "../lib/board";
import {
  type GestureAction,
  type GestureContext,
  type GestureEvent,
  type GestureState,
  initialGesture,
  isDrawing,
  reduceBoardGesture,
} from "../lib/boardGesture";
import type { BoardReferenceInfo } from "../lib/boardReference";
import {
  boardContext,
  canvasRatio,
  clampScroll,
  hasAbove,
  hasBelow,
  maxScroll,
  scrollBar,
  toBoardPoint,
  wheelDelta,
} from "../lib/boardView";
import type { ConversationSummary } from "../lib/history";
import { toBase64 } from "../lib/images";
import type { BoardMode } from "../lib/prefs";
import { BoardAskBar } from "./BoardAskBar";
import { BoardReference } from "./BoardReference";
import { BoardFullHeader, BoardOptions, BoardSideHeader } from "./BoardToolbar";

interface BoardPanelProps {
  strokes: Stroke[];
  /** 这块画板开出来的子会话，列在底部，随时能点开。 */
  sessions: ConversationSummary[];
  onOpenChild: (id: string) => void;
  onStrokes: (strokes: Stroke[]) => void;
  /** 拿框选的那一块开子会话。 */
  onAskBoard: (file: File) => void;
  attachBoard: boolean;
  onAttachBoard: (value: boolean) => void;
  /** 后端支持画板旁观才有这个开关。 */
  canWatch: boolean;
  watchBoard: boolean;
  onWatchBoard: (value: boolean) => void;
  /** 旁观设置：笔迹安静多久才自动看、两次自动看至少隔多久（毫秒）。 */
  glanceQuietMs: number;
  glanceMinGapMs: number;
  /** 主会话正在回答：旁观和「问 AI」都不去打扰。 */
  busy: boolean;
  /** 带给旁观的上下文：最近一条提问。 */
  getQuestion: () => string | undefined;
  /** 带给旁观的最近几轮对话（学生的问题 + AI 的解答），旁观拿它对照画板上的推导。 */
  getGlanceContext: () => string | undefined;
  /** 把旁观提示连同画板图片预填进主会话输入框。 */
  onAskNote: (file: File, note: string) => void;
  mode: BoardMode;
  /** 窗口够宽才给全屏 / 侧边的切换按钮。 */
  canToggleMode: boolean;
  onToggleMode: () => void;
  /** 全屏时顶部参照的题干；展开时才去取。 */
  getReference: () => BoardReferenceInfo | undefined;
  /** 把画板连同这句话发进主会话。 */
  onAskAI: (file: File, text: string) => void;
  onClose: () => void;
}

/** 旁观的图要能看清分数和正负号：640 宽在 iPad 上太糊，手写的最后一行容易看错。 */
const WATCH_WIDTH = 1024;
const NOTE_FADE_MS = 60_000;
const SCROLLBAR_FADE_MS = 800;
const DEFAULT_ASK = "看看我写得对不对";

/** iPadOS 备忘录那样的手写板：侧边 / 全屏两种摆法，竖向还能滚。 */
export const BoardPanel = memo(function BoardPanel({
  strokes: savedStrokes,
  sessions,
  onOpenChild,
  onStrokes,
  onAskBoard,
  attachBoard,
  onAttachBoard,
  canWatch,
  watchBoard,
  onWatchBoard,
  glanceQuietMs,
  glanceMinGapMs,
  busy,
  getQuestion,
  getGlanceContext,
  onAskNote,
  mode,
  canToggleMode,
  onToggleMode,
  getReference,
  onAskAI,
  onClose,
}: BoardPanelProps) {
  const { strokes, canUndo, canRedo, commit, undo, redo } = useBoardHistory(
    savedStrokes,
    onStrokes,
  );
  const full = mode === "full";
  const panelRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useStylusGuard(canvasRef);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const viewHeight = size.width > 0 ? size.height / size.width : 1;
  const [tool, setTool] = useState<BoardTool>("pen");
  const [inking, setInking] = useState(false);
  const [scrollY, setScrollY] = useState(0);
  const scrollRef = useRef(0);
  /** 强制重画一次的计数：取消半笔这类不改状态的回退靠它触发。 */
  const [paint, setPaint] = useState(0);
  /** 拖完一次再夹视口：橡皮拖到一半时笔迹变少，视口不能在手指下面跳。 */
  const [viewTick, setViewTick] = useState(0);
  const [scrolling, setScrolling] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [reference, setReference] = useState<BoardReferenceInfo>();
  // 手势状态只放在 ref 里、不进 React 状态：一笔的 down/move/up 可能在同一个事件循环里
  // 处理完，读 state 会拿到旧值；画到一半的点也不该触发重渲染。规则本身在 boardGesture.ts。
  const gesture = useRef<GestureState>(initialGesture());
  /** 刚画的这一笔已经定型、画到画布上的段数（只是增量绘制的进度，手势不管画布）。 */
  const drawn = useRef(0);
  /** 最新笔迹：橡皮和抬笔要基于它算，事件里不能读到上一次渲染的那一份。 */
  const strokesRef = useRef(strokes);
  useLayoutEffect(() => {
    strokesRef.current = strokes;
  });
  const [selection, setSelection] = useState<BoardRect>();
  const scrollRaf = useRef<number | undefined>(undefined);
  const hideScroll = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // wheel 的原生监听只在挂载时绑一次，调最新一次渲染的 dispatch（函数声明会提升）。
  const dispatchRef = useRef(dispatch);
  useLayoutEffect(() => {
    dispatchRef.current = dispatch;
  });

  const bottom = useMemo(() => inkBottom(strokes), [strokes]);
  const signature = useMemo(() => boardSignature(strokes), [strokes]);

  const showScrollBar = useCallback(() => {
    setScrolling(true);
    if (hideScroll.current !== undefined) clearTimeout(hideScroll.current);
    hideScroll.current = setTimeout(() => setScrolling(false), SCROLLBAR_FADE_MS);
  }, []);
  useEffect(
    () => () => {
      if (hideScroll.current !== undefined) clearTimeout(hideScroll.current);
    },
    [],
  );

  const scrollTo = useCallback(
    (next: number) => {
      const clamped = clampScroll(next, bottom, viewHeight);
      if (clamped === scrollRef.current) return;
      scrollRef.current = clamped;
      showScrollBar();
      // 滚动和重画都合并到一帧：一次滚动只重画一次，笔迹多也不掉帧。
      if (scrollRaf.current !== undefined) return;
      scrollRaf.current = requestAnimationFrame(() => {
        scrollRaf.current = undefined;
        setScrollY(scrollRef.current);
      });
    },
    [bottom, viewHeight, showScrollBar],
  );
  useEffect(
    () => () => {
      if (scrollRaf.current !== undefined) cancelAnimationFrame(scrollRaf.current);
    },
    [],
  );

  // 切换侧边 / 全屏、旋转、改窗口大小：视口顶部对应的 y 不变，只夹回合法范围。
  // 手指还按着的时候不夹（擦掉一笔会让 inkBottom 变小，视口跟着跳会把后面的擦除带到别的笔上）。
  useEffect(() => {
    if (isDrawing(gesture.current.phase)) return;
    const clamped = clampScroll(scrollRef.current, bottom, viewHeight);
    if (clamped === scrollRef.current) return;
    scrollRef.current = clamped;
    setScrollY(clamped);
  }, [bottom, viewHeight, viewTick]);

  // 笔迹整体变了、滚动、取消半笔都重画；一笔画到一半由 pointer move 接着画，不走这里。
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0 || size.height === 0) return;
    const ratio = canvasRatio(size.width, size.height, window.devicePixelRatio || 1);
    const width = Math.round(size.width * ratio);
    const height = Math.round(size.height * ratio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = boardContext(canvas);
    if (!context) return;
    const view = { scale: canvas.width, x: 0, y: scrollY };
    renderStrokes(context, strokes, view);
    const phase = gesture.current.phase;
    if (phase.kind === "draw") drawn.current = drawStroke(context, phase.stroke, view);
  }, [size, strokes, scrollY, paint]);

  // 尺寸变化可能每帧都来（切模式、旋转、软键盘），合并到一帧里只调一次 setState。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let frame: number | undefined;
    let next = { width: 0, height: 0 };
    const observer = new ResizeObserver(([entry]) => {
      next = { width: entry.contentRect.width, height: entry.contentRect.height };
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        setSize((current) =>
          current.width === next.width && current.height === next.height ? current : next,
        );
      });
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, []);

  // CSS 的 user-select 已经挡住大部分选中，但触控笔长按在 iOS 上仍可能开启选择 /
  // 查询菜单；再在面板上拦一次。输入框要留着，不然没法选字和粘贴。
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const stop = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea")) return;
      event.preventDefault();
    };
    panel.addEventListener("selectstart", stop);
    panel.addEventListener("contextmenu", stop);
    return () => {
      panel.removeEventListener("selectstart", stop);
      panel.removeEventListener("contextmenu", stop);
    };
  }, []);

  // 滚轮 / 触控板；用原生监听才拿得到 passive: false，才能拦住页面滚动。
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const onWheel = (event: WheelEvent) => {
      const target = event.target;
      // 输入框自己的滚动和撤销交给它。
      if (target instanceof HTMLElement && ["TEXTAREA", "INPUT"].includes(target.tagName)) return;
      const canvas = canvasRef.current;
      if (!canvas || event.ctrlKey) return;
      event.preventDefault();
      dispatchRef.current({ type: "wheel", delta: wheelDelta(event, canvas.clientWidth) });
    };
    panel.addEventListener("wheel", onWheel, { passive: false });
    return () => panel.removeEventListener("wheel", onWheel);
  }, []);

  // 进入全屏把焦点移进面板，Esc / 关闭后交给 App 还给打开它的按钮。
  useEffect(() => {
    if (full) panelRef.current?.focus();
  }, [full]);

  /** 画板坐标：以宽度为单位，加上视口偏移。 */
  function pointAt(canvas: HTMLCanvasElement, clientX: number, clientY: number): Vec {
    return clampPoint(
      toBoardPoint(clientX, clientY, canvas.getBoundingClientRect(), scrollRef.current),
    );
  }

  /** 把一笔新增的点接着画到画布上。 */
  function extend(canvas: HTMLCanvasElement, stroke: Stroke) {
    const context = boardContext(canvas);
    if (!context) return;
    const view = { scale: canvas.width, x: 0, y: scrollRef.current };
    drawn.current = drawStroke(context, stroke, view, drawn.current);
  }

  /** 手势算出来的动作：这里只落到画布、撤销栈和视口上。 */
  function run(actions: GestureAction[], canvas: HTMLCanvasElement | null) {
    for (const action of actions) {
      switch (action.type) {
        case "startStroke":
          drawn.current = 0;
          setInking(true);
          if (canvas) extend(canvas, action.stroke);
          break;
        case "appendStroke":
          if (canvas) extend(canvas, action.stroke);
          break;
        case "commitStroke":
          drawn.current = 0;
          setInking(false);
          strokesRef.current = action.strokes;
          commit(action.strokes);
          break;
        case "cancelStroke":
          drawn.current = 0;
          setInking(false);
          setPaint((count) => count + 1);
          break;
        case "erase":
          strokesRef.current = action.strokes;
          commit(action.strokes, action.amend);
          break;
        case "selection":
          setSelection(action.rect);
          break;
        case "scrollTo":
          scrollTo(action.scroll);
          break;
        case "settleView":
          setViewTick((tick) => tick + 1);
          break;
      }
    }
  }

  /** 指针事件只在这里读 DOM（坐标、画布宽度），规则交给 boardGesture 的纯函数。 */
  function dispatch(event: GestureEvent) {
    const canvas = canvasRef.current;
    const context: GestureContext = {
      tool,
      strokes: strokesRef.current,
      scroll: scrollRef.current,
      width: canvas?.clientWidth ?? 0,
      point: (clientX, clientY) =>
        canvas ? pointAt(canvas, clientX, clientY) : { x: 0, y: scrollRef.current },
    };
    const result = reduceBoardGesture(gesture.current, event, context);
    gesture.current = result.state;
    run(result.actions, canvas);
  }

  function handleDown(event: React.PointerEvent<HTMLCanvasElement>) {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 有些环境（老 Safari、合成的指针事件）拿不到指针捕获，不影响按坐标画。
    }
    dispatch({
      type: "down",
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      clientX: event.clientX,
      clientY: event.clientY,
      pressure: event.pressure,
      // 时间戳用来认出「上一次按下的抬笔晚到」（iPad 上笔尖快速离屏再落下时会出现）。
      timeStamp: event.timeStamp,
    });
  }

  function handleMove(event: React.PointerEvent<HTMLCanvasElement>) {
    // 触控笔每秒上报 240 个点，浏览器默认合并成每帧一个，笔迹会有棱角；把被合并的点也交过去。
    const samples = event.nativeEvent.getCoalescedEvents?.() ?? [];
    dispatch({
      type: "move",
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      clientX: event.clientX,
      clientY: event.clientY,
      pressure: event.pressure,
      samples,
    });
  }

  function handleUp(event: React.PointerEvent<HTMLCanvasElement>) {
    dispatch({
      type: "up",
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      timeStamp: event.timeStamp,
    });
  }

  /** 系统手势、掌压或 Pencil 工具栏打断了这一笔：丢掉半笔，不要当成正常抬笔存下来。 */
  function handleCancel(event: React.PointerEvent<HTMLCanvasElement>) {
    dispatch({ type: "cancel", pointerId: event.pointerId, timeStamp: event.timeStamp });
  }

  const [note, setNote] = useState<string>();
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(undefined), NOTE_FADE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  const [looking, setLooking] = useState(false);
  const [lookResult, setLookResult] = useState<"clear" | "failed">();
  useEffect(() => {
    if (!lookResult) return;
    const timer = setTimeout(() => setLookResult(undefined), 5000);
    return () => clearTimeout(timer);
  }, [lookResult]);

  const { glanceNow } = useBoardWatcher({
    enabled: watchBoard && canWatch,
    signature,
    paused: busy,
    quietMs: glanceQuietMs,
    minGapMs: glanceMinGapMs,
    glance: async () => {
      const image = await boardImage(strokes, { width: WATCH_WIDTH });
      if (!image) return null;
      const data = await toBase64(image);
      return boardGlance(
        `data:${image.type};base64,${data}`,
        getQuestion()?.slice(0, 300),
        getGlanceContext()?.slice(0, 2000),
      );
    },
    onNote: setNote,
    onEmpty: () => setLookResult("clear"),
  });

  async function askNote() {
    const text = note;
    const file = await boardImage(strokes, { width: 840 });
    setNote(undefined);
    if (file && text) onAskNote(file, text);
  }

  async function lookNow() {
    if (!canWatch || looking || busy || strokes.length === 0) return;
    setLooking(true);
    setLookResult(undefined);
    try {
      const found = await glanceNow();
      // undefined = 自动旁观正在跑，这次没看；别误报「没发现问题」。
      if (found === undefined) setLookResult(undefined);
      else if (!found) setLookResult("clear");
    } catch {
      setLookResult("failed");
    } finally {
      setLooking(false);
    }
  }

  async function askSelection() {
    if (!selection) return;
    const file = await boardImage(strokes, { rect: selection });
    if (!file) return;
    setSelection(undefined);
    onAskBoard(file);
  }

  async function askAI(text: string) {
    if (busy || strokes.length === 0) return;
    setSending(true);
    try {
      const file = await boardImage(strokes, { width: 840 });
      if (!file) return;
      setAskOpen(false);
      onAskAI(file, text.trim() || DEFAULT_ASK);
    } finally {
      setSending(false);
    }
  }

  function toggleReference() {
    if (referenceOpen) {
      setReferenceOpen(false);
      return;
    }
    setReference(getReference());
    setReferenceOpen(true);
  }

  function selectTool(value: BoardTool) {
    setTool(value);
    if (value !== "select") setSelection(undefined);
  }

  const bar = scrollBar(scrollY, bottom, viewHeight);
  const press = usePress();
  const toolProps = { tool, onTool: selectTool };
  const historyProps = {
    canUndo,
    canRedo,
    hasStrokes: strokes.length > 0,
    onUndo: undo,
    onRedo: redo,
    onClear: () => commit([]),
  };
  const canLook = canWatch && strokes.length > 0 && !busy;
  const optionProps = {
    attachBoard,
    onAttachBoard,
    canWatch,
    watchBoard,
    onWatchBoard,
    looking,
    canLook,
    onLookNow: () => void lookNow(),
  };
  const askDisabled = strokes.length === 0 ? "画板里还没有内容" : busy ? "主会话正在回答，等它说完再问" : undefined;

  return (
    <section
      ref={panelRef}
      className={`board-panel${full ? " board-full" : ""}`}
      role="dialog"
      aria-label={full ? "画板（全屏）" : "画板"}
      aria-modal={full || undefined}
      tabIndex={-1}
    >
      {full ? (
        <BoardFullHeader
          {...toolProps}
          {...historyProps}
          canWatch={optionProps.canWatch}
          looking={optionProps.looking}
          canLook={optionProps.canLook}
          onLookNow={optionProps.onLookNow}
          optionsOpen={optionsOpen}
          onOptions={() => setOptionsOpen((open) => !open)}
          canToggle={canToggleMode}
          onToggleMode={onToggleMode}
          onClose={onClose}
          askOpen={askOpen}
          onAsk={() => setAskOpen((open) => !open)}
          referenceOpen={referenceOpen}
          onReference={toggleReference}
        />
      ) : (
        <BoardSideHeader
          {...toolProps}
          {...historyProps}
          canToggle={canToggleMode}
          onToggleMode={onToggleMode}
          onClose={onClose}
        />
      )}

      {full && <BoardReference open={referenceOpen} reference={reference} />}
      {/* 侧边一直显示开关行；全屏里点「选项」才展开，不占画布。 */}
      {(!full || optionsOpen) && <BoardOptions {...optionProps} />}

      <div className="board-canvas-wrap">
        <canvas
          ref={canvasRef}
          className="board-canvas"
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={handleUp}
          onPointerCancel={handleCancel}
          onLostPointerCapture={(event) =>
            dispatch({ type: "release", pointerId: event.pointerId, timeStamp: event.timeStamp })
          }
        />
        {selection && (
          <div
            className="board-select-box"
            style={{
              left: selection.x * size.width,
              top: (selection.y - scrollY) * size.width,
              width: selection.width * size.width,
              height: selection.height * size.width,
            }}
          />
        )}
        {bar && (
          <div
            className={`board-scrollbar${scrolling ? " is-visible" : ""}`}
            style={{ top: `${bar.top * 100}%`, height: `${bar.height * 100}%` }}
          />
        )}
        {hasAbove(scrollY) && (
          <button type="button" className="board-jump up" {...press(() => scrollTo(0))}>
            ↑ 上面还有笔迹
          </button>
        )}
        {hasBelow(bottom, scrollY, viewHeight) && (
          <button
            type="button"
            className="board-jump down"
            {...press(() => scrollTo(maxScroll(bottom, viewHeight)))}
          >
            ↓ 下面还有笔迹
          </button>
        )}
        {strokes.length === 0 && !inking && (
          <p className="board-empty">在这儿随手写、画。全屏更好写；写完了发给模型看看。</p>
        )}
      </div>

      {lookResult && (
        <div className="board-look-result" role="status">
          {lookResult === "clear" ? "AI 看了一眼，没发现明显问题" : "现在看不了，稍后再试"}
        </div>
      )}

      {note && (
        <Flex align="center" gap={8} className="board-note" role="status">
          <span className="board-note-text">AI 觉得：{note}</span>
          <Button size="small" type="primary" {...press(() => void askNote())}>
            问问 AI
          </Button>
          <Button size="small" type="text" {...press(() => setNote(undefined))}>
            忽略
          </Button>
        </Flex>
      )}

      {(selection || (!full && sessions.length > 0)) && (
        <footer className="board-foot">
          {selection ? (
            <Flex align="center" wrap gap={8} className="board-selection">
              <ScissorOutlined />
              <span>用框选的这块开子会话</span>
              <Button size="small" type="primary" {...press(() => void askSelection())}>
                就用这块
              </Button>
              <Button size="small" type="text" {...press(() => setSelection(undefined))}>
                取消
              </Button>
            </Flex>
          ) : (
            <Flex align="center" gap={6} wrap className="board-sessions">
              <DropboxOutlined />
              {sessions.map((session) => (
                <Button
                  key={session.id}
                  size="small"
                  {...press(() => onOpenChild(session.id))}
                >
                  顺便一提 · {session.turns ?? 0}
                </Button>
              ))}
            </Flex>
          )}
        </footer>
      )}

      {full && askOpen && (
        <BoardAskBar
          disabledReason={askDisabled}
          sending={sending}
          onSend={(text) => void askAI(text)}
          onClose={() => setAskOpen(false)}
        />
      )}
    </section>
  );
});
