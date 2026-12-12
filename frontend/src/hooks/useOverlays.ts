import type { UIMessage } from "ai";
import { type RefObject, useEffect, useReducer, useRef } from "react";

import type { ChildAnchor } from "../lib/history";
import type { ReadingPosition } from "../lib/readingLibrary";

/** 个人资料是从哪儿进来的；答题记录 / 试卷历史返回时要原样带回。 */
export type ProfileFocus = "memory" | "analysis";
export type ProfileBack = { focus?: ProfileFocus; from?: "settings" };

/** 设置、个人资料、答题记录、试卷历史共用一个整屏面板，同时只有一个。 */
export type SheetView =
  | { view: "settings" }
  | ({ view: "profile" } & ProfileBack)
  | { view: "answers"; back?: ProfileBack }
  | { view: "exams"; back?: ProfileBack };

/** 正在打开的子会话；有值时右侧抽屉（或放大后的主区域）显示它。 */
export interface ActiveChild {
  scrollTo?: string;
  id: string;
  /** 继承的上下文（前 contextCount 条）加上自己的消息。 */
  messages: UIMessage[];
  contextCount: number;
  anchor: ChildAnchor;
  /** 挂在哪个主会话上；文件子会话不挂。第一次提问时才会真的建记录。 */
  parentId?: string;
  /** 先放进输入框的引用。 */
  quote?: string;
  /** 从画板或文件框选开出来的子会话：先放进输入框的图片。 */
  files?: File[];
}

/** 侧栏那种抽屉：一次只留一个，打开新的就收起窄窗口里的侧栏。 */
export type DrawerName = "sidebar" | "learning" | "notebook" | "bank" | "library";

export interface ReaderState {
  file: File;
  /** 每打开一次加一：重新打开同一个文件也要当成新的一份。 */
  key: number;
  id?: string;
  position?: ReadingPosition;
}

export interface OverlaysState {
  sheet?: SheetView;
  /** 用户自己打开的全屏问卷；首启自动弹的那一次由 `surveyVisible` 另外算进来。 */
  survey: boolean;
  child?: ActiveChild;
  /** 子会话放大到主区域显示。 */
  childExpanded: boolean;
  reader?: ReaderState;
  readerRevision: number;
  /** 画板（侧滑手写板）是否展开，笔迹按会话分开存。 */
  board: boolean;
  drawers: Record<DrawerName, boolean>;
}

const DRAWERS_CLOSED: Record<DrawerName, boolean> = {
  sidebar: false,
  learning: false,
  notebook: false,
  bank: false,
  library: false,
};

export function initialOverlays(initial: Partial<OverlaysState> = {}): OverlaysState {
  return {
    sheet: undefined,
    survey: false,
    child: undefined,
    childExpanded: false,
    reader: undefined,
    readerRevision: 0,
    board: false,
    ...initial,
    drawers: { ...DRAWERS_CLOSED, ...initial.drawers },
  };
}

export type OverlayAction =
  /** 直接指定面板显示哪一页。 */
  | { type: "sheet:open"; sheet: SheetView }
  /** 从个人资料进答题记录 / 试卷历史；返回时要回到原来的画像定位和来路。 */
  | { type: "sheet:forward"; view: "answers" | "exams" }
  /** 返回上一层；没有上一层就关掉。 */
  | { type: "sheet:back" }
  | { type: "sheet:close" }
  | { type: "survey:open" }
  | { type: "survey:close" }
  | { type: "child:open"; child: ActiveChild }
  | { type: "child:expand"; expanded: boolean }
  | { type: "child:messages"; id: string; messages: UIMessage[] }
  | { type: "child:close" }
  | ({ type: "reader:open" } & Omit<ReaderState, "key">)
  | { type: "reader:close" }
  | { type: "board:open" }
  | { type: "board:close" }
  | { type: "drawer:open"; name: DrawerName }
  | { type: "drawer:close"; name: DrawerName }
  /** 换会话前把抽屉、子会话、画板、阅读器都收起来（面板和问卷不动）。 */
  | { type: "views:reset" };

/**
 * 面板的上一层：答题记录 / 试卷历史回个人资料，从设置进来的个人资料回设置，其余没有上一层（关掉）。
 * `undefined` 既是「没有上一层」，也是「面板本来就关着」。
 */
export function sheetBack(sheet: SheetView | undefined): SheetView | undefined {
  if (!sheet) return undefined;
  if (sheet.view === "answers" || sheet.view === "exams") return { view: "profile", ...sheet.back };
  if (sheet.view === "profile" && sheet.from === "settings") return { view: "settings" };
  return undefined;
}

/**
 * 浮层状态机的纯部分。约定：
 * - 面板（`sheet`）只有一个，答题记录 / 试卷历史的返回落点随它一起记，换会话不动它；
 * - 阅读器和画板互斥：打开一个就收起另一个（两块浮层叠在一起会挡住内容）；
 * - 打开抽屉会收起窄窗口的侧栏，抽屉之间彼此不动（和原来的行为一致）。
 */
export function reduceOverlays(state: OverlaysState, action: OverlayAction): OverlaysState {
  switch (action.type) {
    case "sheet:open":
      // 面板整屏盖住一切：抽屉都收起来，关掉后回到底下的对话（和一块块手动 setSheet 时一样）。
      return { ...state, sheet: action.sheet, drawers: { ...DRAWERS_CLOSED } };
    case "sheet:forward":
      return {
        ...state,
        drawers: { ...DRAWERS_CLOSED },
        sheet: {
          view: action.view,
          back:
            state.sheet?.view === "profile"
              ? { focus: state.sheet.focus, from: state.sheet.from }
              : undefined,
        },
      };
    case "sheet:back":
      return { ...state, sheet: sheetBack(state.sheet) };
    case "sheet:close":
      return { ...state, sheet: undefined };
    case "survey:open":
      // 问卷是整屏的，进来时把面板和抽屉都收掉，不再叠在它下面。
      return { ...state, sheet: undefined, survey: true, drawers: { ...DRAWERS_CLOSED } };
    case "survey:close":
      return { ...state, survey: false };
    case "child:open":
      return { ...state, child: action.child, childExpanded: false };
    case "child:expand":
      return { ...state, childExpanded: action.expanded };
    case "child:messages":
      if (state.child?.id !== action.id) return state;
      return { ...state, child: { ...state.child, messages: action.messages } };
    case "child:close":
      return { ...state, child: undefined, childExpanded: false };
    case "reader:open":
      return {
        ...state,
        board: false,
        readerRevision: state.readerRevision + 1,
        reader: {
          file: action.file,
          key: state.readerRevision + 1,
          ...(action.id ? { id: action.id } : {}),
          ...(action.position ? { position: action.position } : {}),
        },
      };
    case "reader:close":
      return { ...state, reader: undefined };
    case "board:open":
      return { ...state, reader: undefined, board: true };
    case "board:close":
      return { ...state, board: false };
    case "drawer:open":
      // 抽屉一次只留一个（打开新的就先收起原来那个），并把整屏面板收掉。
      return {
        ...state,
        sheet: undefined,
        ...(action.name === "sidebar" ? {} : { board: false, reader: undefined }),
        drawers: { ...DRAWERS_CLOSED, [action.name]: true },
      };
    case "drawer:close":
      return { ...state, drawers: { ...state.drawers, [action.name]: false } };
    case "views:reset":
      // 换会话：抽屉（侧栏那条）、子会话、画板、阅读器都收起来；右侧的笔记本 / 题库 / 学习由调用方自己关。
      return {
        ...state,
        child: undefined,
        childExpanded: false,
        board: false,
        reader: undefined,
        drawers: { ...state.drawers, sidebar: false },
      };
  }
}

export type Layer = "child" | "survey" | "sheet" | "board" | "reader";

export interface LayerOptions {
  /** 问卷正铺在屏幕上（含首启自动弹的那一次，它不在状态里）。不传就看 `state.survey`。 */
  surveyVisible?: boolean;
  /** 画板是全屏、而且宽得能退回侧边；窄窗口没有侧边，传 false。 */
  boardFull?: boolean;
}

/**
 * 从下到上的叠放次序，和样式里的 z-index 一致：
 * 侧边画板 20 < 阅读器 30 < 全屏画板 70 < 面板 100 < 问卷 300 < 子会话抽屉 1000。
 */
function stack(state: OverlaysState, options: LayerOptions): { layer: Layer; z: number }[] {
  const items: { layer: Layer; z: number }[] = [];
  if (state.board) items.push({ layer: "board", z: options.boardFull ? 70 : 20 });
  if (state.reader) items.push({ layer: "reader", z: 30 });
  if (state.sheet) items.push({ layer: "sheet", z: 100 });
  if (options.surveyVisible ?? state.survey) items.push({ layer: "survey", z: 300 });
  if (state.child) items.push({ layer: "child", z: 1000 });
  return items.sort((left, right) => left.z - right.z);
}

/** 最上面那一层（Esc 先关它）。 */
export function topLayer(state: OverlaysState, options: LayerOptions = {}): Layer | undefined {
  return stack(state, options).pop()?.layer;
}

export type EscapeAction = "reader" | "board-side" | "board-close" | "none";

/**
 * Esc 落在哪一层。面板、问卷、子会话各自处理 Esc（它们的组件里还要区分「返回上一层」），
 * 所以它们在最上面时这里返回 `none`；阅读器直接关掉，全屏画板先退回侧边，侧边画板才关掉。
 */
export function escapeAction(state: OverlaysState, options: LayerOptions = {}): EscapeAction {
  const top = topLayer(state, options);
  if (top === "reader") return "reader";
  if (top === "board") return options.boardFull ? "board-side" : "board-close";
  return "none";
}

/** 盖住对话的面板：设置 / 个人资料 / 子会话 / 问卷。它们开着时 App 不抢 Esc。 */
export function isModal(state: OverlaysState, options: LayerOptions = {}): boolean {
  return Boolean(state.sheet || state.child || (options.surveyVisible ?? state.survey));
}

/** 阅读器和画板这两块浮在对话上的浮层（关掉后要把焦点还给打开它的按钮）。 */
export function isOverlay(state: OverlaysState): boolean {
  return state.board || state.reader !== undefined;
}

/** 关掉浮层后焦点该回到哪个按钮：从「阅读器 / 画板还开着」变成「都关了」时给最后关掉的那一个。 */
export function focusReturn(
  previous: OverlaysState | undefined,
  next: OverlaysState,
): "file" | "board" | undefined {
  if (!previous || next.reader || next.board) return undefined;
  if (previous.reader) return "file";
  if (previous.board) return "board";
  return undefined;
}

export interface OverlaysOptions {
  /** 画板是全屏、而且宽得能退回侧边；窄窗口没有侧边，传 false。 */
  boardFull?: boolean;
  /** 挂载时就已经开着的浮层（iPad 首次启动直接进设置）。 */
  initial?: Partial<OverlaysState>;
  /**
   * 问卷还会因为「首启还没答过」自己弹出来。它不在状态里（要靠后端状态和后端能力算），
   * 但 Esc 和「有没有面板盖着」都得算上它，否则 Esc 会把下面的画板一起关掉。
   */
  surveyAutoOpen?: boolean;
  /** Esc 把全屏画板退回侧边：改偏好，不改这里的状态。 */
  onBoardSide?: () => void;
  /** 关掉阅读器 / 画板后焦点回到这两个按钮。 */
  fileOpener?: RefObject<HTMLElement | null>;
  boardOpener?: RefObject<HTMLElement | null>;
}

/**
 * 浮层的状态与连带副作用：打开 / 关闭的互斥关系在 `reduceOverlays` 里，
 * Esc 的次序和关闭后的焦点留在这里。App 只负责画和把动作派进来。
 */
export function useOverlays(options: OverlaysOptions = {}) {
  const { surveyAutoOpen, boardFull, onBoardSide, fileOpener, boardOpener } = options;
  const [state, dispatch] = useReducer(reduceOverlays, options.initial, initialOverlays);
  const surveyShown = Boolean(surveyAutoOpen) || state.survey;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const action = escapeAction(state, { surveyVisible: surveyShown, boardFull });
      if (action === "reader") dispatch({ type: "reader:close" });
      else if (action === "board-side") onBoardSide?.();
      else if (action === "board-close") dispatch({ type: "board:close" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, surveyShown, boardFull, onBoardSide]);

  // 浮层关掉后，读屏和键盘的焦点回到打开它的按钮，不要掉到页面最前面。
  const previous = useRef<OverlaysState | undefined>(undefined);
  useEffect(() => {
    const target = focusReturn(previous.current, state);
    previous.current = state;
    if (!target || document.activeElement !== document.body) return;
    const opener = (target === "file" ? fileOpener : boardOpener)?.current;
    if (opener?.isConnected && !opener.closest("[hidden], [inert]")) opener.focus();
  }, [state, fileOpener, boardOpener]);

  return {
    state,
    dispatch,
    modalOpen: isModal(state, { surveyVisible: surveyShown }),
    overlayOpen: isOverlay(state),
  };
}
