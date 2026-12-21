import {
  ArrowLeftOutlined,
  ExpandOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  HighlightOutlined,
  MenuOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import zhCN from "antd/locale/zh_CN";
import { App as AntApp, Badge, Button, ConfigProvider, Drawer, theme } from "antd";
import type { UIMessage } from "ai";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import "./styles/settings.css";
import "./styles/workspace.css";

import { AuthView } from "./components/AuthView";
import { ConversationPanel } from "./components/ConversationPanel";
import { LoadingBlock } from "./components/Loading";
import { ChatView } from "./components/ChatView";
import { ReviewButton } from "./components/ReviewButton";
import { TeacherNotice } from "./components/TeacherNotice";
import { WorkspaceNav, type WorkspacePage } from "./components/WorkspaceNav";
import type { SettingsPage } from "./components/SettingsView";
import type { TeacherBrief } from "./components/TodayBrief";
import { useCapabilities } from "./hooks/useCapabilities";
import { DarkModeContext, useDarkMode } from "./hooks/useDarkMode";
import { useChildSessions } from "./hooks/useChildSessions";
import { useDynamicType } from "./hooks/useDynamicType";
import { useHistory } from "./hooks/useHistory";
import { useLearningSummary } from "./hooks/useLearningSummary";
import { useMediaQuery } from "./hooks/useMediaQuery";
import { type ActiveChild, sheetBack, useOverlays } from "./hooks/useOverlays";
import { useReadingLibrary } from "./hooks/useReadingLibrary";
import { useStableCallback } from "./hooks/useStableCallback";
import { TeacherProvider } from "./hooks/useTeacher";
import { useSurveyStatus } from "./hooks/useSurveyStatus";
import { useViewportFit } from "./hooks/useViewportFit";
import { useWindowControls } from "./hooks/useWindowControls";
import { logoutAccount, fetchMe } from "./lib/auth";
import { type BackendConfig, backendFetch, backendUrl, checkHealth, getConfig } from "./lib/backend";
import {
  SESSION_EXPIRED_EVENT,
  type AuthUser,
  type StoredSession,
  clearSession,
  getSession,
  saveSession,
} from "./lib/session";
import {
  type BankFilters,
  type BankTab,
  type Suggestion,
  type UiAction,
  planAction,
} from "./lib/actions";
import { type Stroke, boardAnchorId, boardImage, boardSignature } from "./lib/board";
import { boardReference } from "./lib/boardReference";
import { type BoardSaver, createBoardSaver } from "./lib/boardSave";
import { type BoardStore, openBoardStore } from "./lib/boardStore";
import { clientContext, type LearningState } from "./lib/chat";
import { currentView } from "./lib/view";
import {
  type CoachPlace,
  type CoachState,
  dismiss as dismissCoach,
  isDismissed,
  loadCoach,
  markSeen,
  rememberConversation,
  rememberLoop,
  rememberPlace,
  returningDays,
  saveCoach,
} from "./lib/coach";
import { classifyConversation } from "./lib/classify";
import type { BoardSnapshot } from "./lib/clientTools";
import { fileId } from "./lib/fileId";
import type { DrillSeed } from "./lib/drills";
import { discardDrafts, listDrafts } from "./lib/drafts";
import { type ChildAnchor, type ConversationSummary, type StoredConversation, newConversationId } from "./lib/history";
import { toBase64 } from "./lib/images";
import { generateAnalysis } from "./lib/insights";
import { openLinksExternally } from "./lib/links";
import {
  type LearningTab,
  addConcept,
  reviewPrompt,
  starters,
} from "./lib/learning";
import { textOf } from "./lib/messages";
import { type BookmarkSource, addBookmark, fileSource, fileSourceLocation, quizPrompt } from "./lib/notebook";
import type { ReadingDocument, ReadingPosition } from "./lib/readingLibrary";
import {
  type BoardMode,
  type Preferences,
  effectiveBoardMode,
  getPreferences,
  updatePreferences,
} from "./lib/prefs";
import { isTouchDevice } from "./lib/platform";
import { limitQuote } from "./lib/quote";
import { localDate } from "./lib/plan";
import { SURVEY_PROMPT, shouldAutoOpen } from "./lib/survey";
import { dailyWrap, shouldWrap } from "./lib/wrap";

const BankPanel = lazy(() => import("./components/BankPanel").then(({ BankPanel }) => ({ default: BankPanel })));
const BoardPanel = lazy(() => import("./components/BoardPanel").then(({ BoardPanel }) => ({ default: BoardPanel })));
const DrillPractice = lazy(() => import("./components/DrillPractice").then(({ DrillPractice }) => ({ default: DrillPractice })));
const StudyPanel = lazy(() => import("./components/StudyPanel").then(({ StudyPanel }) => ({ default: StudyPanel })));
const FileViewer = lazy(() => import("./components/FileViewer").then(({ FileViewer }) => ({ default: FileViewer })));
const LearningPanel = lazy(() => import("./components/LearningPanel").then(({ LearningPanel }) => ({ default: LearningPanel })));
const NotebookPanel = lazy(() => import("./components/NotebookPanel").then(({ NotebookPanel }) => ({ default: NotebookPanel })));
const ProfilePage = lazy(() => import("./components/ProfilePage").then(({ ProfilePage }) => ({ default: ProfilePage })));
const QuickChat = lazy(() => import("./components/QuickChat").then(({ QuickChat }) => ({ default: QuickChat })));
const ReadingLibrary = lazy(() => import("./components/ReadingLibrary").then(({ ReadingLibrary }) => ({ default: ReadingLibrary })));
const AnswerHistory = lazy(() => import("./components/profile/AnswerHistory").then(({ AnswerHistory }) => ({ default: AnswerHistory })));
const ExamHistory = lazy(() => import("./components/profile/ExamHistory").then(({ ExamHistory }) => ({ default: ExamHistory })));
const ExamSession = lazy(() => import("./components/exam/ExamSession").then(({ ExamSession }) => ({ default: ExamSession })));
const SettingsView = lazy(() => import("./components/SettingsView").then(({ SettingsView }) => ({ default: SettingsView })));
const SurveyFlow = lazy(() => import("./components/survey/SurveyFlow").then(({ SurveyFlow }) => ({ default: SurveyFlow })));

function DeferredViewLoading() {
  return (
    <div className="deferred-view-loading">
      <LoadingBlock className="deferred-view-loading-card" label="正在打开界面…" />
    </div>
  );
}

function useVisited(active: boolean) {
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  return active || visited;
}

const HEALTH_INTERVAL_MS = 15_000;
/** 窗口至少这么宽才常驻侧栏；iPad 竖屏、台前调度的小窗口走抽屉。 */
const SIDEBAR_QUERY = "(min-width: 768px)";
/** 侧栏 280 + 画板 392 之后，对话区还剩 400 左右才并排；再窄画板就浮在对话上面。 */
const BOARD_DOCK_QUERY = "(min-width: 950px)";

const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif';

const PLACE_SCREENS: Record<string, string> = {
  bank: "真题",
  learning: "我的学习",
  notebook: "笔记本",
  reader: "阅读器",
  exam: "考试",
  profile: "个人资料",
  settings: "设置",
  chat: "对话",
};

/** 上次停在哪，给欢迎页一句人话；只报界面和题号，不报内容。 */
function lastPlaceLabel(place: CoachPlace): string {
  const screen = PLACE_SCREENS[place.screen] ?? place.screen;
  if (place.screen === "bank" && place.questionId) {
    const number = place.questionId.split("-").pop();
    return `真题第 ${number || place.questionId} 题`;
  }
  if (place.screen === "learning" && place.tab === "plan") return "学习计划";
  if (place.screen === "learning" && place.tab === "mistakes") return "错题本";
  if (place.screen === "learning" && place.tab === "drill") return "AI 短练";
  if (place.screen === "reader" && place.tab === "library") return "学习资料";
  return screen;
}

interface Session {
  id: string;
  messages: UIMessage[];
  /** 新建后自动发出的第一条提问（开始复习）。 */
  autoSend?: string;
  /** 新建后先放进输入框的引用（不自动发送）。 */
  quote?: string;
  /** 搜索或打开笔记来源时滚到这条消息。 */
  scrollTo?: string;
}

function useBackendOnline(config: BackendConfig): boolean | undefined {
  // 连同检查的是哪个地址一起记下，换了地址就不再沿用上一个地址的结果。
  const [checked, setChecked] = useState<{ config: BackendConfig; ok: boolean }>();

  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    const check = () => {
      if (document.visibilityState === "hidden" || running) return;
      running = true;
      void checkHealth(config, controller.signal)
        .then((ok) => {
          if (!controller.signal.aborted) setChecked({ config, ok });
        })
        .finally(() => { running = false; });
    };
    check();
    const timer = setInterval(check, HEALTH_INTERVAL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [config]);

  return checked?.config === config ? checked.ok : undefined;
}

function Workspace({
  preferences,
  onPreferences,
  user,
  onLogout,
}: {
  preferences: Preferences;
  onPreferences: (preferences: Preferences) => void;
  user: AuthUser;
  onLogout: () => void;
}) {
  const config = getConfig();
  // 老师的本地记忆：上次离开的时间、上次打开的会话、关掉的提示。只在启动时读一次。
  const [coach, setCoach] = useState<CoachState>(() => loadCoach(localStorage));
  const coachRef = useRef(coach);
  /** 改老师记忆统一走这里：state、离开时写的 ref、localStorage 三处一起更新。 */
  const changeCoach = useCallback((next: CoachState) => {
    coachRef.current = next;
    setCoach(next);
    saveCoach(localStorage, next);
  }, []);
  /** 离开时没有闭包可用：当前界面和没做完的事先放在 ref 里。 */
  const placeRef = useRef<CoachPlace | undefined>(undefined);
  const loopRef = useRef<{ openLoop?: string; nextStep?: string }>({});
  const returning = returningDays(coach);
  // 离开时记一笔：下次打开能说「欢迎回来」；卸载/隐藏都要写，Tauri 关窗不一定走卸载。
  useEffect(() => {
    const mark = () => {
      let next = markSeen(coachRef.current);
      if (placeRef.current) next = rememberPlace(next, placeRef.current);
      next = rememberLoop(next, loopRef.current.openLoop, loopRef.current.nextStep);
      coachRef.current = next;
      saveCoach(localStorage, next);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") mark();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", mark);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", mark);
      mark();
    };
  }, []);
  const [session, setSession] = useState<Session>(() => ({
    id: newConversationId(),
    messages: [],
  }));

  /** 「我的学习」当前页签；个人资料里的错题本入口直接落到错题本。 */
  const [learningTab, setLearningTab] = useState<LearningTab>("learning");
  const [practice, setPractice] = useState<DrillSeed>();
  const [bankContext, setBankContext] = useState<{ tab: string; questionId?: string }>();
  /** 错题本「再批一次」：打开题库并预填这道题的作答。 */
  const [bankTarget, setBankTarget] = useState<{ questionId: string; text: string }>();
  const [bankTab, setBankTab] = useState<BankTab>();
  /** 建议里带的筛选 / 题号：打开真题抽屉时直接落过去。 */
  const [bankFilters, setBankFilters] = useState<BankFilters>();
  const [bankQuestion, setBankQuestion] = useState<string>();
  const [planDate, setPlanDate] = useState<string>();
  const [notebookQuery, setNotebookQuery] = useState<string>();
  const [settingsFocus, setSettingsFocus] = useState<SettingsPage>();
  /** 快捷提问：试卷 / 真题里「问 AI」用，浮在当前界面右下角，关闭即毁、不进会话列表。 */
  const [quickAsk, setQuickAsk] = useState<{
    id: string;
    prompt: string;
    examId?: string;
    images?: File[];
  }>();
  /** 从成绩页去了主对话之后留着的一颗「回试卷成绩」。 */
  const [examReturn, setExamReturn] = useState<string>();
  /** 正在 App 这一层打开的考试：从上面那颗按钮回来，不经过真题抽屉，也就不会先闪一下面板。 */
  const [reopenExam, setReopenExam] = useState<string>();
  const { message } = AntApp.useApp();
  /** 主会话正在回答；画板旁观据此不打扰。 */
  const [answering, setAnswering] = useState(false);
  /** 画板旁观的提示要预填进主会话输入框的内容；`send` 为真时预填完直接发出（全屏画板里问 AI）。 */
  const [prefill, setPrefill] = useState<{
    id: number;
    text: string;
    files: File[];
    send?: boolean;
  }>();
  // 记着笔迹属于哪个会话：换会话后、新笔迹还没读回来之前，不能拿旧会话的笔迹去画、去存。
  const [boardState, setBoardState] = useState<{
    id: string;
    strokes: Stroke[];
    updatedAt?: number;
  }>(() => ({ id: session.id, strokes: [] }));
  const boardStrokes = useMemo(
    () => (boardState.id === session.id ? boardState.strokes : []),
    [boardState, session.id],
  );
  // 指纹是 O(总点数) 的；App 每次重渲染都算一遍会跟着流式回答掉帧。
  const boardSignatureValue = useMemo(() => boardSignature(boardStrokes), [boardStrokes]);
  /** 这个文件的内容标识和已有的子会话；key 对不上说明还是上一份文件的结果。 */
  const [fileInfo, setFileInfo] = useState<{
    key: number;
    id: string;
    sessions: ConversationSummary[];
  }>();
  /** 阅读器里当前主要可见的 PDF 页；key 对不上说明是上一份文件的页码。 */
  const [readerPage, setReaderPage] = useState<{ key: number | undefined; page: number }>();
  /** 顶栏里「整理」按钮的落脚处，由当前主会话的 ChatView 往里放。 */
  const [organizeSlot, setOrganizeSlot] = useState<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importingFile, setImportingFile] = useState(false);
  const fileButtonRef = useRef<HTMLElement | null>(null);
  const boardButtonRef = useRef<HTMLButtonElement>(null);
  const workspaceNavRef = useRef<HTMLElement>(null);
  const boardStoreRef = useRef<Promise<BoardStore> | null>(null);
  const boardStore = useCallback(() => {
    boardStoreRef.current ??= openBoardStore();
    return boardStoreRef.current;
  }, []);
  const boardSaver = useRef<BoardSaver | undefined>(undefined);
  boardSaver.current ??= createBoardSaver((id, strokes) => {
    void boardStore().then((store) => store.save(id, strokes));
  });

  const online = useBackendOnline(config);
  const capabilities = useCapabilities(config, online);
  const { summary, refresh: refreshLearning } = useLearningSummary(capabilities.learning, config);
  const survey = useSurveyStatus(capabilities.learning, config);
  // 还没有任何答案、也没点过「以后再说」：问卷会自己弹出来，不挡着提问，右上角随时能退出。
  const autoSurvey = shouldAutoOpen(
    capabilities.learning,
    survey.status,
    preferences.surveyDismissed,
  );
  // 会话自动按学科 / 考点分组：后台问一次 `/classify`，失败静默（旧后端就是全在「未分类」）。
  const history = useHistory({ classify: classifyConversation });
  const { children: loadChildren, byFile: loadByFile, saveChild, has: hasConversation } = history;
  /** 当前主会话上挂着的子引用会话（BTW），显示成回答末尾的小气泡。 */
  const { items: childSessions, refresh: refreshChildren } = useChildSessions(
    session.id,
    loadChildren,
  );
  // 只订阅断点，不订阅像素宽度：拖窗口时只有跨过 768 / 1100 的那一下才重渲染。
  const wide = useMediaQuery(SIDEBAR_QUERY);
  const dockBoard = useMediaQuery(BOARD_DOCK_QUERY);
  // 窄窗口里侧边本来就铺满，直接按全屏摆；不改写偏好，回到宽窗口还是原来的模式。
  const boardMode: BoardMode = effectiveBoardMode(preferences.boardMode, dockBoard);

  const setBoardMode = useCallback(
    (next: BoardMode) => {
      onPreferences(updatePreferences({ ...getPreferences(), boardMode: next }));
    },
    [onPreferences],
  );
  const toggleBoardMode = useCallback(() => {
    setBoardMode(getPreferences().boardMode === "full" ? "side" : "full");
  }, [setBoardMode]);
  /** Esc 把全屏画板退回侧边（窄窗口没有侧边，那边 Esc 直接关掉，所以这里不传 full）。 */
  const restoreBoardSide = useCallback(() => setBoardMode("side"), [setBoardMode]);

  // 抽屉、面板、问卷、子会话、阅读器、画板的开关和它们的先后次序都在浮层状态机里。
  const overlays = useOverlays({
    surveyAutoOpen: autoSurvey,
    boardFull: dockBoard && preferences.boardMode === "full",
    onBoardSide: restoreBoardSide,
    fileOpener: fileButtonRef,
    boardOpener: boardButtonRef,
  });
  const { dispatch } = overlays;
  const {
    sheet,
    survey: surveyOpen,
    child: activeChild,
    childExpanded,
    reader,
    board: boardOpen,
    drawers,
  } = overlays.state;
  const readerFile = reader?.file;
  const readerKey = reader?.key;
  const readerInfo = fileInfo?.key === readerKey ? fileInfo : undefined;
  const readingLibrary = useReadingLibrary(drawers.library);
  const showNotebook = useVisited(capabilities.learning && drawers.notebook);
  const showBank = useVisited(capabilities.bank && drawers.bank);
  const showLearning = useVisited(capabilities.learning && drawers.learning);
  const showLibrary = useVisited(drawers.library);
  /** 全屏画板：主区域和侧栏保持挂载但不可见、不可聚焦。 */
  const boardFull = boardOpen && boardMode === "full";
  const surveyVisible = surveyOpen || autoSurvey;
  const workspacePage: WorkspacePage = drawers.bank && capabilities.bank
    ? "bank"
    : drawers.learning && capabilities.learning
      ? "learning"
      : drawers.notebook && capabilities.learning
        ? "notebook"
        : drawers.library
          ? "library"
          : "chat";

  const previousPage = useRef<WorkspacePage>("chat");
  useLayoutEffect(() => {
    const previous = previousPage.current;
    previousPage.current = workspacePage;
    if (previous === "chat" || workspacePage !== "chat" || overlays.modalOpen) return;
    if (document.activeElement === document.body || document.activeElement?.closest("[hidden]")) {
      workspaceNavRef.current?.querySelector<HTMLElement>(`[data-page="${previous}"]`)?.focus();
    }
  }, [workspacePage, overlays.modalOpen]);
  /** 面板的上一层（答题记录回个人资料、从设置进来的个人资料回设置）；没有就关掉。 */
  const sheetUp = sheetBack(sheet);

  const closeBoard = useCallback(() => {
    boardSaver.current?.flush();
    dispatch({ type: "board:close" });
  }, [dispatch]);

  const save = history.save;
  const deleted = useRef(new Set<string>());
  /** 主会话最近一次交回来的消息：开子会话时拿它当上下文，ChatView 里的实时消息 App 拿不到。 */
  const latest = useRef<Session>(undefined);
  // 会话内容在生成结束后由 ChatView 交回来，这里统一写进本机历史。
  const persist = useCallback(
    (id: string, messages: UIMessage[]) => {
      if (deleted.current.has(id)) return;
      latest.current = { id, messages };
      void save(id, messages);
      // 一次回答结束：这一轮的作答已被后端记下，到期数可能变了。
      refreshLearning();
    },
    [save, refreshLearning],
  );

  const title = history.items.find((item) => item.id === session.id)?.title ?? "新对话";

  useEffect(() => {
    if (!readerFile || readerKey === undefined) return;
    let active = true;
    void (reader?.id ? Promise.resolve(reader.id) : fileId(readerFile))
      .then(async (id) => {
        const sessions = await loadByFile(id);
        if (id.includes(".")) sessions.push(...await loadByFile(id.split(".")[0]));
        return { key: readerKey, id, sessions };
      })
      .then((info) => {
        if (active) setFileInfo(info);
      }).catch(() => { if (active) void message.warning("无法读取关联对话"); });
    return () => {
      active = false;
    };
  }, [readerFile, readerKey, reader?.id, loadByFile, message]);

  // 一个会话一块画板，换会话就换成那一块；旧会话还没落盘的笔迹先写完再读新的。
  useEffect(() => {
    boardSaver.current?.flush();
    let active = true;
    const id = session.id;
    void boardStore()
      .then(async (store) => ({ strokes: await store.load(id), updatedAt: await store.updatedAt(id) }))
      .then(({ strokes, updatedAt }) => {
        if (!active) return;
        // 读盘期间可能已经落笔：这份笔迹以本地为准，别被读回来的空画板盖掉（之后还会写盘）。
        setBoardState((current) =>
          current.id === id && current.strokes.length > 0
            ? { ...current, updatedAt }
            : { id, strokes, updatedAt },
        );
      });
    return () => {
      active = false;
    };
  }, [boardStore, session.id]);

  const updateBoard = useCallback(
    (strokes: Stroke[]) => {
      setBoardState({ id: session.id, strokes, updatedAt: Date.now() });
      boardSaver.current?.schedule(session.id, strokes);
    },
    [session.id],
  );

  // 页面被切走、关掉时写盘：防抖窗口里的最后一笔不能丢。
  useEffect(() => {
    const flush = () => boardSaver.current?.flush();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  /** 打开一个已经存在的子会话（BTW）。 */
  async function openChild(id: string) {
    const stored = await history.load(id);
    if (stored) showChild(stored);
  }

  function showChild(stored: StoredConversation, scrollTo?: string) {
    if (!stored.anchor) return;
    dispatch({
      type: "child:open",
      child: {
        id: stored.id,
        scrollTo,
        messages: stored.messages,
        contextCount: stored.contextCount ?? 0,
        anchor: stored.anchor,
        parentId: stored.parentId,
        quote: stored.anchor.kind === "message" ? stored.anchor.quote : undefined,
      },
    });
  }

  function startDraft(draft: Omit<ActiveChild, "id">) {
    dispatch({ type: "child:open", child: { id: newConversationId(), ...draft } });
  }

  /**
   * 开一份子会话草稿：带上主会话到这一刻为止的全部消息当上下文，之后主会话怎么聊都不再进这个子会话。
   * 提问之前不落库，也就不会在主会话里留气泡。
   */
  function draftChild(messageId: string, extra: { quote?: string; files?: File[] } = {}) {
    const context = latest.current?.id === session.id ? latest.current.messages : session.messages;
    startDraft({
      messages: context,
      contextCount: context.length,
      parentId: session.id,
      anchor: { kind: "message", messageId, quote: extra.quote ?? "" },
      ...extra,
    });
  }

  const activeChildRef = useRef(activeChild);
  useEffect(() => {
    activeChildRef.current = activeChild;
  }, [activeChild]);

  // 子会话的消息在生成结束后交回来：第一次保存时建记录（之后气泡才会出现），
  // 同时更新这里手里的副本，放大/缩小时重新挂载读到的是最新的。
  const persistChildMessages = useCallback(
    (id: string, messages: UIMessage[]) => {
      const child = activeChildRef.current;
      if (!child || child.id !== id) return;
      const { anchor, parentId } = child;
      refreshLearning();
      void saveChild(id, messages, { parentId, anchor, contextCount: child.contextCount })
        .then(async () => {
          if (anchor.kind === "file") {
            const sessions = await loadByFile(anchor.fileId);
            setFileInfo((info) => (info?.id === anchor.fileId ? { ...info, sessions } : info));
          } else if (parentId) {
            await refreshChildren(parentId);
          }
        })
        .then(() => dispatch({ type: "child:messages", id, messages }));
    },
    [saveChild, loadByFile, refreshChildren, refreshLearning, dispatch],
  );

  /** 画板里框选的那块开子会话：图片先进输入框，提问之后才建记录。 */
  function askFromBoard(file: File) {
    boardSaver.current?.flush();
    dispatch({ type: "board:close" });
    draftChild(boardAnchorId(session.id), { files: [file] });
  }

  /** 文件里选中的文字、框选的一块（扫描页、图片）开子会话；阅读器留在下面，抽屉关掉就回到原来的位置。 */
  async function askFromFile(extra: { quote?: string; files?: File[] }) {
    const file = readerFile;
    if (!file) return;
    // 内容标识是异步算的，图快一点选完就问时还没算好，这里现算一次。
    const anchor: ChildAnchor = {
      kind: "file",
      fileId: reader?.id ?? readerInfo?.id ?? (await fileId(file)),
      name: file.name,
    };
    startDraft({ messages: [], contextCount: 0, anchor, ...extra });
  }

  /** 打开文件时收起画板：两块浮层同时出现会挡住内容（状态机里 reader:open 已经这么做）。 */
  function openReader(picked: File, options: { id?: string; position?: ReadingPosition } = {}) {
    boardSaver.current?.flush();
    dispatch({ type: "reader:open", file: picked, ...options });
  }

  function rememberOpener() {
    fileButtonRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }

  async function readFromLibrary(id: string, page?: number) {
    rememberOpener();
    try {
      const store = await readingLibrary.store();
      let item = await store.get(id);
      if (!item && !id.includes(".")) {
        const matches = (await store.list()).filter((doc) => doc.id.startsWith(`${id}.`));
        if (matches.length > 1) {
          void message.info("这条旧摘录对应多个版本，请在资料中选择原文件");
          return;
        }
        item = matches[0];
      }
      const file = item && await store.read(item);
      if (!item || !file) {
        void message.warning("本机缺少这份资料，重新导入后可回到原页");
        return;
      }
      await store.opened(item.id);
      void readingLibrary.reload();
      openReader(file, { id: item.id, position: page ? { kind: "pdf", page } : item.position });
    } catch {
      void message.error("读取本机资料失败，请重试");
    }
  }

  async function importReadingFile(file: File) {
    if (!file.size) {
      void message.error("文件是空的，请选择其他资料");
      return;
    }
    setImportingFile(true);
    try {
      const store = await readingLibrary.store();
      const item = await store.add(file);
      await store.opened(item.id);
      void readingLibrary.reload();
      openReader(file, { id: item.id, position: item.position });
    } catch {
      void message.warning("未能存入本机资料库，本次仅临时打开");
      openReader(file);
    } finally {
      setImportingFile(false);
    }
  }

  const { savePosition } = readingLibrary;
  const saveReadingPosition = useCallback((position: ReadingPosition) => {
    if (reader?.id) void savePosition(reader.id, position).catch(() => {
      void message.warning({ key: "reading-save", content: "阅读进度未保存，请检查本机空间" });
    });
  }, [reader?.id, savePosition, message]);

  function pickFile() {
    rememberOpener();
    fileInputRef.current?.click();
  }

  async function changeReadingFile(item: ReadingDocument, action: "pin" | "remove") {
    try {
      const store = await readingLibrary.store();
      if (action === "pin") await store.pin(item.id, !item.pinned);
      else await store.remove(item.id);
      await readingLibrary.reload();
    } catch {
      void message.error("未能修改本机资料，请重试");
    }
  }

  /** 模型要看画板时导出整块画板；空画板返回 undefined。 */
  const viewBoard = async (): Promise<BoardSnapshot | undefined> => {
    const image = await boardImage(boardStrokes, { width: 840 });
    return image && { data: await toBase64(image), mediaType: image.type };
  };

  /** 画板旁观参考的上下文：最近一条提问。 */
  const lastQuestion = () => {
    const messages = latest.current?.id === session.id ? latest.current.messages : session.messages;
    const user = messages.filter((message) => message.role === "user").pop();
    return user && textOf(user);
  };

  /** 旁观还要看到最近的问答，才能核对画板上的推导和最终结果，而不是只看题目猜。 */
  const glanceContext = () => {
    const messages = latest.current?.id === session.id ? latest.current.messages : session.messages;
    return messages
      .filter((message) => message.role === "user" || message.role === "assistant")
      .slice(-4)
      .map((message) => `${message.role === "user" ? "学生" : "AI"}：${textOf(message)}`)
      .join("\n\n");
  };

  /** 当前最上层的界面；模型据此知道学生在哪个面板，而不是只看到一句提问。 */
  const currentViewState = () =>
    currentView({
      examId: reopenExam,
      reader: Boolean(readerFile),
      sheet: sheet?.view,
      bankOpen: drawers.bank,
      bankTab: bankContext?.tab,
      bankQuestionId: bankContext?.questionId,
      learningOpen: drawers.learning,
      learningTab: practice ? "drill" : learningTab,
      notebookOpen: drawers.notebook,
      libraryOpen: drawers.library,
    });

  /** 学习摘要里能安全给模型看的聚合数字；不传掌握度明细。 */
  const currentLearning = (): LearningState | undefined =>
    capabilities.learning
      ? {
          due_count: summary.dueCount,
          weak_topics: summary.weakTopics,
          today_done: summary.todayPlan?.done,
          today_total: summary.todayPlan?.total,
          overdue: summary.todayPlan?.overdue,
          exam_days_left: summary.examDaysLeft ?? undefined,
        }
      : undefined;

  // 离开应用时没有闭包可用：每次渲染把当前界面和没做完的事放进 ref。
  const openPlanItem = summary.todayPlan?.items.find((item) => !item.done);
  const openLoop = openPlanItem?.text;
  const nextStep = openPlanItem
    ? `补完「${openPlanItem.text}」`
    : summary.dueNames[0]
      ? `复习「${summary.dueNames[0]}」`
      : undefined;
  useEffect(() => {
    const view = currentViewState();
    placeRef.current = {
      screen: view.screen,
      ...(view.tab ? { tab: view.tab } : {}),
      ...(view.question_id ? { questionId: view.question_id } : {}),
      ...(title !== "新对话" ? { title } : {}),
    };
    loopRef.current = { openLoop, nextStep };
  });

  /** 随请求带给后端的环境；画板只属于主会话，文件是正在打开的阅读器。 */
  const contextFor = (withBoard: boolean) => () =>
    clientContext({
      board: withBoard
        ? { strokes: boardStrokes.length, updatedAt: boardState.updatedAt ?? Date.now() }
        : undefined,
      file: readerFile
        ? { name: readerFile.name, page: readerPage && readerPage.key === readerKey ? readerPage.page : undefined }
        : undefined,
      detail: preferences.detail,
      view: currentViewState(),
      learning: currentLearning(),
    });

  /** 画板开出来的子会话没有对应消息，气泡不会出现在回答里，改在画板底部列出来。 */
  const fromBoard = useCallback(
    (item: ConversationSummary) =>
      item.anchor?.kind === "message" && item.anchor.messageId === boardAnchorId(session.id),
    [session.id],
  );

  /** 换会话前把抽屉、子会话、画板、阅读器都收起来（面板和问卷不动）。 */
  function resetViews() {
    boardSaver.current?.flush();
    setPrefill(undefined);
    dispatch({ type: "views:reset" });
  }

  function openPractice(seed: DrillSeed) {
    resetViews();
    setPractice(seed);
    setLearningTab("learning");
    dispatch({ type: "drawer:open", name: "learning" });
  }

  function practiceExcerpt(text: string, source?: BookmarkSource | null) {
    const page = source && fileSourceLocation(source)?.page;
    openPractice({
      excerpt: Array.from(text).slice(0, 4000).join(""),
      source: source ? `《${source.title.slice(0, 100)}》${page ? ` · 第 ${page} 页` : ""}` : "笔记摘录",
    });
  }

  /** 学生接受了 AI 的建议：只调界面上已有的入口，功能不可用时说一句、不报错。 */
  function runAction(action: UiAction | Suggestion): boolean {
    const suggestion = typeof action === "string" ? undefined : action;
    const name: UiAction = typeof action === "string" ? action : action.action;
    const plan = planAction(name, { capabilities, dueNames: summary.dueNames }, suggestion);
    if (plan.kind === "unavailable") {
      void message.info(plan.message);
      return false;
    }
    if (name === "start_review") {
      const topic = suggestion?.concepts?.[0] ?? summary.dueNames[0] ?? summary.weakTopics[0];
      openPractice({ topic, excerpt: suggestion?.objective, source: suggestion?.objective ? `短练目标 · ${topic}` : topic ? "本次复习考点" : undefined });
      return true;
    }
    if (plan.kind === "conversation") {
      startNew(plan.prompt);
      return true;
    }
    if (plan.kind === "review") {
      void addConcept(plan.concept).then(
        () => {
          refreshLearning();
          void message.success(`已把「${plan.concept}」加入复习；可在我的学习里移除`);
        },
        (error: unknown) => {
          void message.error(error instanceof Error ? error.message : "加入复习失败");
        },
      );
      return true;
    }
    if (plan.kind === "bookmark") {
      // 收藏成功的提示由 `bookmark` 统一给，这里不再弹第二条。
      void bookmark(plan.text);
      return true;
    }
    resetViews();
    if (plan.kind === "drawer") {
      if (plan.name === "learning") {
        setPractice(undefined);
        if (plan.tab) setLearningTab(plan.tab);
        setPlanDate(plan.date);
      }
      if (plan.name === "bank") {
        setBankTab(plan.tab);
        setBankFilters(plan.filters);
        setBankQuestion(plan.questionId);
      }
      if (plan.name === "notebook") setNotebookQuery(plan.query);
      dispatch({ type: "drawer:open", name: plan.name });
      return true;
    }
    if (plan.view === "settings") {
      setSettingsFocus(plan.focus);
      dispatch({ type: "sheet:open", sheet: { view: "settings" } });
    } else if (plan.view === "profile") {
      dispatch({
        type: "sheet:open",
        sheet: { view: "profile", ...(plan.focus ? { focus: plan.focus } : {}) },
      });
    } else {
      dispatch({ type: "sheet:open", sheet: { view: plan.view } });
    }
    return true;
  }

  function startNew(autoSend?: string, quote?: string) {
    // 「回试卷成绩」只服务从成绩页离开后的那段对话，换了会话就不该再留着。
    setExamReturn(undefined);
    setSession({ id: newConversationId(), messages: [], autoSend, quote });
    resetViews();
  }

  /**
   * 快捷提问点「全屏」：把这次聊出来的消息带进主界面，成为一条正常的会话（存进列表）。
   * 还在生成（消息为空）就按原提问重来一次。来自成绩页的，顺手留一颗回去的按钮。
   */
  function continueQuick(messages: UIMessage[]) {
    const ask = quickAsk;
    if (!ask) return;
    setQuickAsk(undefined);
    // 主界面不该还压着真题、笔记本、学习或试卷历史；`views:reset` 只收左侧抽屉。
    resetViews();
    dispatch({ type: "drawer:close", name: "bank" });
    dispatch({ type: "drawer:close", name: "notebook" });
    dispatch({ type: "drawer:close", name: "learning" });
    dispatch({ type: "sheet:close" });
    if (messages.length > 0) {
      const id = newConversationId();
      setSession({ id, messages });
      void save(id, messages);
    } else {
      setSession({ id: newConversationId(), messages: [], autoSend: ask.prompt });
    }
    if (ask.examId) setExamReturn(ask.examId);
  }

  // 做成稳定引用：题库面板的取数 effect 依赖它，内联箭头会让每次渲染都中止重取。
  const clearBankTarget = useCallback(() => setBankTarget(undefined), []);
  const clearBankTab = useCallback(() => setBankTab(undefined), []);
  const clearBankRequest = useCallback(() => {
    setBankFilters(undefined);
    setBankQuestion(undefined);
  }, []);
  const clearPlanDate = useCallback(() => setPlanDate(undefined), []);
  const clearNotebookQuery = useCallback(() => setNotebookQuery(undefined), []);
  const clearSettingsFocus = useCallback(() => setSettingsFocus(undefined), []);

  /** 离开问卷：记下「以后再说」，之后只能从设置或个人资料里进。 */
  function closeSurvey() {
    dispatch({ type: "survey:close" });
    onPreferences(updatePreferences({ ...getPreferences(), surveyDismissed: true }));
    survey.refresh();
    refreshLearning();
  }

  /** 问卷改完让 AI 重新看一遍：新开一个会话自动提问，顺手把学习分析也重写一份。 */
  function askAfterSurvey() {
    closeSurvey();
    startNew(SURVEY_PROMPT);
    // 分析要跑半分钟，后台生成；失败不打扰，个人资料里还能手动再来一次。
    void generateAnalysis().catch(() => {});
  }

  /** 收藏选中的文字；来源记下会话和消息，笔记本里才能跳回来。 */
  async function bookmark(text: string, source?: BookmarkSource): Promise<boolean> {
    try {
      await addBookmark(text, source);
      void message.success("已收藏");
      return true;
    } catch (error) {
      void message.error(error instanceof Error ? error.message : "收藏失败");
      return false;
    }
  }

  /** 来源会话在本机时切过去并滚到那条消息；子会话（BTW）照常开抽屉。 */
  async function openSource(source: BookmarkSource) {
    const location = fileSourceLocation(source);
    if (location) return readFromLibrary(location.id, location.page);
    await openConversation(source.conversation_id, source.message_id ?? undefined);
  }

  /** 读文件时的选区没有会话可回，来源记成这份文件。 */
  async function bookmarkFromFile(text: string, selectedPage?: number) {
    if (!readerFile) return;
    const id = reader?.id ?? readerInfo?.id ?? (await fileId(readerFile));
    const page = readerPage && readerPage.key === readerKey ? readerPage.page : undefined;
    await bookmark(text, fileSource(id, readerFile.name, selectedPage ?? page));
  }

  async function openConversation(id: string, scrollTo?: string) {
    const stored = id === session.id ? undefined : await history.load(id);
    if (!stored && id !== session.id) {
      void message.warning("本机已找不到这段对话");
      return;
    }
    const main = stored?.parentId ? await history.load(stored.parentId) : stored;
    setExamReturn(undefined);
    resetViews();
    if (workspacePage !== "chat") dispatch({ type: "drawer:close", name: workspacePage });
    const target = stored?.anchor ? undefined : scrollTo;
    if (main && !main.anchor && main.id !== session.id) {
      setSession({ id: main.id, messages: main.messages, scrollTo: target });
      changeCoach(rememberConversation(coachRef.current, main.id, main.title));
    } else {
      setSession((current) => ({ ...current, scrollTo: target }));
    }
    if (stored?.anchor) showChild(stored, scrollTo);
  }

  async function deleteConversation(id: string) {
    deleted.current.add(id);
    boardSaver.current?.flush();
    const removed = await history.remove(id);
    if (!removed) {
      deleted.current.delete(id);
      void message.error("删除失败，已保留会话和草稿");
      return;
    }
    discardDrafts(removed);
    void (await boardStore()).clear(id);
    dispatch({ type: "child:close" });
    if (id === session.id) startNew();
  }

  async function clearHistory() {
    deleted.current.add(session.id);
    boardSaver.current?.flush();
    if (!await history.clear()) {
      deleted.current.delete(session.id);
      void message.error("清空失败，已保留会话和草稿");
      return;
    }
    discardDrafts();
    void (await boardStore()).clearAll();
    startNew();
  }

  const displayName = user.nickname || user.email;
  const profileInfo = {
    initial: Array.from(displayName)[0] ?? "我",
    title: displayName,
    subtitle: user.email,
    avatarSrc: backendUrl(`/avatars/${encodeURIComponent(user.avatar)}`, config.baseUrl),
  };
  /** 欢迎页最上面的一行老师状态；没有学习数据时整个不给。 */
  const brief: TeacherBrief | undefined = capabilities.learning
    ? {
        now: new Date(),
        dueCount: summary.dueCount,
        examDaysLeft: summary.examDaysLeft,
        returningDays: returning,
        overdue: summary.todayPlan?.overdue ?? 0,
        lastConversationTitle: coach.lastConversationTitle,
        lastPlace: coach.lastView ? lastPlaceLabel(coach.lastView) : undefined,
        openLoop: coach.openLoop,
        nextStep: coach.nextStep ?? nextStep,
        canReview: true,
        canPlan: true,
      }
    : undefined;
  const wrapKey = `wrap:${localDate()}`;
  const wrap =
    capabilities.learning &&
    summary.todayPlan &&
    shouldWrap(new Date(), summary.todayPlan) &&
    !isDismissed(coach, wrapKey)
      ? dailyWrap({
          now: new Date(),
          todayPlan: summary.todayPlan,
          dueCount: summary.dueCount,
          weakTopic: summary.weakTopics[0],
          openLoop: openLoop ?? coach.openLoop,
        })
      : undefined;
  const panel = (
    <ConversationPanel
      open={drawers.sidebar}
      items={history.items}
      activeId={session.id}
      loaded={history.loaded}
      entrancesPending={capabilities.pending}
      hasMore={history.hasMore}
      loadingMore={history.loadingMore}
      onNew={() => startNew()}
      onResumeDraft={(id, quote) => {
        resetViews();
        setExamReturn(undefined);
        setSession({ id, messages: [], quote });
      }}
      onSelect={(id, target) => void openConversation(id, target)}
      onRename={(id, next) => void history.rename(id, next)}
      onPin={(id, pinned) => void history.pin(id, pinned)}
      onSearch={history.search}
      onDelete={(id) => void deleteConversation(id)}
      onLoadMore={history.loadMore}
      profile={{
        ...profileInfo,
        onOpen: () => dispatch({ type: "sheet:open", sheet: { view: "profile" } }),
      }}
      learning={
        capabilities.learning
          ? {
              dueCount: summary.dueCount,
              onOpen: () => dispatch({ type: "drawer:open", name: "learning" }),
            }
          : undefined
      }
      onOpenNotebook={
        capabilities.learning
          ? () => {
              // 清掉上一次的跳转目标，再点同一条来源才会重新滚动。
              setSession((current) => ({ ...current, scrollTo: undefined }));
              dispatch({ type: "drawer:open", name: "notebook" });
            }
          : undefined
      }
      onOpenBank={
        capabilities.bank
          ? () => dispatch({ type: "drawer:open", name: "bank" })
          : undefined
      }
      onOpenSettings={() => dispatch({ type: "sheet:open", sheet: { view: "settings" } })}
      onLogout={onLogout}
    />
  );

  function navigateWorkspace(page: WorkspacePage) {
    if (page === "chat") {
      if (workspacePage !== "chat") dispatch({ type: "drawer:close", name: workspacePage });
      return;
    }
    if (page === workspacePage) {
      if (page === "learning") setPractice(undefined);
      return;
    }
    boardSaver.current?.flush();
    if (page === "notebook") {
      setSession((current) => ({ ...current, scrollTo: undefined }));
    }
    dispatch({ type: "drawer:open", name: page });
  }

  const status = online === undefined ? "检查连接…" : online ? "已连接" : "无法连接";
  const badge = online === undefined ? "processing" : online ? "success" : "error";
  const boardSessions = useMemo(() => childSessions.filter(fromBoard), [childSessions, fromBoard]);

  // BoardPanel 是 memo 的：回答流式输出时 App 每一帧都重渲染，这些回调必须引用不变。
  const onOpenChild = useStableCallback((id: string) => void openChild(id));
  const onAskBoard = useStableCallback((file: File) => askFromBoard(file));
  const getQuestion = useStableCallback(lastQuestion);
  const getGlanceContext = useStableCallback(glanceContext);
  const getReference = useStableCallback(() => {
    const messages = latest.current?.id === session.id ? latest.current.messages : session.messages;
    return boardReference(messages);
  });
  const onAskNote = useStableCallback((file: File, text: string) => {
    setPrefill({ id: Date.now(), text, files: [file] });
    // 预填进输入框：全屏时看不到输入框，先退回侧边；窄窗口没有侧边，直接收起来。
    setBoardMode("side");
    if (!dockBoard) closeBoard();
  });
  const onAskAI = useStableCallback((file: File, text: string) => {
    setPrefill({ id: Date.now(), text, files: [file], send: true });
    // 回答在主会话里流出来，画板退回侧边才看得见；窄窗口没有侧边，直接收起来。
    setBoardMode("side");
    if (!dockBoard) closeBoard();
  });
  const onAttachBoard = useStableCallback((value: boolean) => {
    onPreferences(updatePreferences({ ...getPreferences(), attachBoard: value }));
  });
  const onWatchBoard = useStableCallback((value: boolean) => {
    onPreferences(updatePreferences({ ...getPreferences(), watchBoard: value }));
  });

  // 子会话在抽屉和主区域之间切换时会重新挂载，所以初始消息取手里最新的那份。
  const childView = activeChild ? (
    <ChatView
      key={activeChild.id}
      sessionId={activeChild.id}
      initialMessages={activeChild.messages}
      contextCount={activeChild.contextCount}
      initialQuote={activeChild.quote}
      scrollToMessageId={activeChild.scrollTo}
      capabilities={capabilities}
      autoRead={preferences.autoRead}
      speechRate={preferences.speechRate}
      sendShortcut={preferences.sendShortcut}
      showThinking={preferences.showThinking}
      thinking={preferences.thinking}
      onThinking={(level) =>
        onPreferences(updatePreferences({ ...preferences, thinking: level }))
      }
      detail={preferences.detail}
      onDetail={(level) => onPreferences(updatePreferences({ ...preferences, detail: level }))}
      showWelcome={false}
      initialFiles={activeChild.files}
      onBookmark={
        capabilities.learning
          ? (text, messageId) =>
              bookmark(text, {
                conversation_id: activeChild.id,
                message_id: messageId ?? null,
                title: activeChild.anchor.kind === "file" ? activeChild.anchor.name : `${title} · 顺便一提`,
              })
          : undefined
      }
      getClientContext={contextFor(false)}
      onAction={runAction}
      onPersist={persistChildMessages}
    />
  ) : null;

  return (
    <TeacherProvider
      enabled={capabilities.assist}
      examMode={Boolean(reopenExam) || (drawers.bank && bankContext?.tab === "exam")}
      view={currentViewState()}
      learning={currentLearning()}
      returningDays={returning}
      onAsk={(text) => setPrefill({ id: Date.now(), text, files: [], send: true })}
      dismissed={coach.dismissed}
      onDismiss={(key) => changeCoach(dismissCoach(coachRef.current, key))}
    >
      <div className={boardFull ? "shell board-fullscreen" : "shell"}>
        <TeacherNotice />
        {/* 会话列表始终默认收起：桌面端也从左侧抽屉打开，给正文留出完整宽度。 */}
        <Drawer
          open={drawers.sidebar}
          onClose={() => dispatch({ type: "drawer:close", name: "sidebar" })}
          placement="left"
          size="min(320px, 100vw)"
          closable={{ "aria-label": "关闭会话列表" }}
          title="会话列表"
          styles={{ body: { padding: 0 } }}
        >
          {panel}
        </Drawer>

      <WorkspaceNav
        page={workspacePage}
        enabled={capabilities}
        dueCount={summary.dueCount}
        inert={boardFull || Boolean(reader || quickAsk || reopenExam) || overlays.modalOpen || drawers.sidebar}
        navRef={workspaceNavRef}
        onNavigate={navigateWorkspace}
        onSettings={() => dispatch({ type: "sheet:open", sheet: { view: "settings" } })}
      />
      <div className="workspace" inert={overlays.modalOpen || drawers.sidebar || Boolean(reader || reopenExam)}>
      {/* 画板浮在右边，窗口够宽时给主区域留出位置，免得盖住输入框；全屏时下面保持挂载但不可见、不可聚焦。 */}
      <main
        className={boardOpen && boardMode === "side" ? "main board-docked" : "main"}
        inert={boardFull || workspacePage !== "chat"}
      >
        <header className={wide ? "topbar" : "topbar topbar-compact"}>
          <Button
            type="text"
            icon={<MenuOutlined />}
            aria-label="会话列表"
            onClick={() => {
              setSession((current) => ({ ...current, scrollTo: undefined }));
              dispatch({ type: "drawer:open", name: "sidebar" });
            }}
          />
          <h1 className="topbar-title" title={title}>{title}</h1>
          <Button
            type="text"
            icon={<PlusOutlined />}
            aria-label="新对话"
            onClick={() => startNew()}
          />
          <span ref={setOrganizeSlot} className="topbar-slot" />
          <Button
            type="text"
            loading={importingFile}
            icon={<FileTextOutlined />}
            aria-label="打开文件"
            onClick={pickFile}
          >
            文件
          </Button>
          <Button
            type="text"
            ref={boardButtonRef}
            icon={<HighlightOutlined />}
            aria-label="画板"
            aria-pressed={boardOpen}
            onClick={() => {
              if (boardOpen) closeBoard();
              else dispatch({ type: "board:open" });
            }}
          >
            画板
          </Button>
          <span className="topbar-connection" aria-label={status} role="status">
            <Badge status={badge} text={status} className="topbar-status" />
          </span>
        </header>

        <ChatView
          key={session.id}
          sessionId={session.id}
          initialMessages={session.messages}
          capabilities={capabilities}
          autoRead={preferences.autoRead}
          speechRate={preferences.speechRate}
          sendShortcut={preferences.sendShortcut}
          showThinking={preferences.showThinking}
          thinking={preferences.thinking}
          onThinking={(level) =>
            onPreferences(updatePreferences({ ...preferences, thinking: level }))
          }
          detail={preferences.detail}
          onDetail={(level) => onPreferences(updatePreferences({ ...preferences, detail: level }))}
          organizeSlot={organizeSlot}
          autoSend={session.autoSend}
          initialQuote={session.quote}
          scrollToMessageId={session.scrollTo}
          suggest={capabilities.suggest && preferences.suggest}
          // 加入复习后到期数会变，侧栏徽标和起手按钮要跟着换
          answerExtra={
            capabilities.learning ? () => <ReviewButton onAdded={refreshLearning} /> : undefined
          }
          onBookmark={
            capabilities.learning
              ? (text, messageId) =>
                  bookmark(text, {
                    conversation_id: session.id,
                    message_id: messageId ?? null,
                    title,
                  })
              : undefined
          }
          starters={starters(
            capabilities,
            summary.dueNames,
            summary.hasConfusion,
            summary.dueCount,
            summary.needsPlan,
            Boolean(brief),
          )}
          todayPlan={summary.todayPlan}
          brief={brief}
          dailyWrap={
            wrap
              ? {
                  text: wrap,
                  onDismiss: () => changeCoach(dismissCoach(coachRef.current, wrapKey)),
                }
              : undefined
          }
          childSessions={childSessions}
          onOpenChild={(id) => void openChild(id)}
          onQuoteChild={(quote, messageId) => draftChild(messageId, { quote })}
          onQuoteBoard={() => boardImage(boardStrokes, { width: 840 })}
          boardSignature={boardSignatureValue}
          attachBoard={preferences.attachBoard}
          prefill={prefill}
          onBusyChange={setAnswering}
          onViewBoard={viewBoard}
          getClientContext={contextFor(true)}
          onAction={runAction}
          onPersist={persist}
        />
      </main>

      {showNotebook && (
        <Suspense fallback={<DeferredViewLoading />}><NotebookPanel
          open={drawers.notebook}
          onClose={() => dispatch({ type: "drawer:close", name: "notebook" })}
          onAsk={(text) => {
            dispatch({ type: "drawer:close", name: "notebook" });
            startNew(undefined, limitQuote(text));
          }}
          onCompare={(text) => {
            dispatch({ type: "drawer:close", name: "notebook" });
            startNew();
            setPrefill({ id: Date.now(), text, files: [] });
          }}
          onQuiz={practiceExcerpt}
          onOpenSource={(source) => void openSource(source)}
          hasConversation={hasConversation}
          requestedQuery={notebookQuery}
          onQueryUsed={clearNotebookQuery}
        /></Suspense>
      )}

      {showBank && (
        <Suspense fallback={<DeferredViewLoading />}><BankPanel
          onPractice={capabilities.learning ? (topic) => openPractice({ topic, source: "真题考点" }) : undefined}
          open={drawers.bank}
          onClose={() => dispatch({ type: "drawer:close", name: "bank" })}
          onAsk={(text, examId, images) => {
            // 不离开当前界面：浮一个快捷提问，关掉就回到成绩页 / 这道题。
            setQuickAsk({ id: newConversationId(), prompt: limitQuote(text), examId, images });
          }}
          onBookmark={capabilities.learning ? (text) => void bookmark(text) : undefined}
          target={bankTarget}
          onTargetUsed={clearBankTarget}
          requestedTab={bankTab}
          onTabUsed={clearBankTab}
          requestedFilters={bankFilters}
          requestedQuestion={bankQuestion}
          onRequestUsed={clearBankRequest}
          vision={capabilities.vision}
          embedding={capabilities.embedding}
          bankMode={preferences.bankMode}
          onBankMode={(next) => onPreferences(updatePreferences({ ...getPreferences(), bankMode: next }))}
          onContext={setBankContext}
        /></Suspense>
      )}

      {capabilities.learning && drawers.learning && practice && (
        <Suspense fallback={<DeferredViewLoading />}><StudyPanel open title="我的学习" className="learning-drawer"
          onClose={() => setPractice(undefined)}>
          <DrillPractice key={config.baseUrl} seed={practice} onChanged={refreshLearning}
            onExcerptUsed={(topic) => setPractice({ topic })}
            onBack={() => setPractice(undefined)}
            onChat={(topic) => {
              setPractice(undefined);
              dispatch({ type: "drawer:close", name: "learning" });
              const names = topic ? [topic, ...summary.dueNames.filter((n) => n !== topic)] : summary.dueNames;
              startNew(practice.excerpt ? quizPrompt(practice.excerpt) : names.length ? reviewPrompt(names) : "请根据最近的学习记录考我，一次一道。");
            }} />
        </StudyPanel></Suspense>
      )}
      {showLearning && (
        <Suspense fallback={<DeferredViewLoading />}><LearningPanel
          open={drawers.learning && !practice}
          tab={learningTab}
          onTabChange={setLearningTab}
          onClose={() => dispatch({ type: "drawer:close", name: "learning" })}
          onReview={(names) => openPractice({ topic: names[0] })}
          onPractice={openPractice}
          onAsk={(text) => {
            dispatch({ type: "drawer:close", name: "learning" });
            startNew(text);
          }}
          onOpenProfile={() => dispatch({ type: "sheet:open", sheet: { view: "profile" } })}
          onRegrade={(questionId, text) => {
            setBankTarget({ questionId, text });
            dispatch({ type: "drawer:open", name: "bank" });
          }}
          onChanged={refreshLearning}
          focusDate={planDate}
          onFocusUsed={clearPlanDate}
        /></Suspense>
      )}

      {showLibrary && <Suspense fallback={<DeferredViewLoading />}><ReadingLibrary
        open={drawers.library}
        items={readingLibrary.items}
        failed={readingLibrary.failed}
        importing={importingFile}
        onRetry={() => void readingLibrary.reload()}
        onClose={() => dispatch({ type: "drawer:close", name: "library" })}
        onPick={pickFile}
        onRead={(item) => void readFromLibrary(item.id)}
        onPin={(item) => void changeReadingFile(item, "pin")}
        onRemove={(item) => changeReadingFile(item, "remove")}
      /></Suspense>}

      </div>

      {boardOpen && (
        <Suspense fallback={<DeferredViewLoading />}><BoardPanel
          key={session.id}
          strokes={boardStrokes}
          sessions={boardSessions}
          onOpenChild={onOpenChild}
          onStrokes={updateBoard}
          onAskBoard={onAskBoard}
          attachBoard={preferences.attachBoard}
          onAttachBoard={onAttachBoard}
          canWatch={capabilities.boardGlance}
          watchBoard={preferences.watchBoard}
          onWatchBoard={onWatchBoard}
          glanceQuietMs={preferences.glanceQuietSeconds * 1000}
          glanceMinGapMs={preferences.glanceMinGapSeconds * 1000}
          busy={answering}
          getQuestion={getQuestion}
          getGlanceContext={getGlanceContext}
          onAskNote={onAskNote}
          mode={boardMode}
          canToggleMode={dockBoard}
          onToggleMode={toggleBoardMode}
          getReference={getReference}
          onAskAI={onAskAI}
          onClose={closeBoard}
        /></Suspense>
      )}

      {reader && (
        <Suspense fallback={<DeferredViewLoading />}><FileViewer
          key={reader.key}
          file={reader.file}
          sessions={readerInfo?.sessions ?? []}
          onOpenChild={(id) => void openChild(id)}
          onQuoteText={(text) => void askFromFile({ quote: text })}
          onQuoteImage={(cropped) => void askFromFile({ files: [cropped] })}
          onPractice={capabilities.learning ? (text, page) =>
            practiceExcerpt(text, fileSource(reader.id ?? "", reader.file.name, page)) : undefined}
          onBookmark={capabilities.learning ? (text, page) => void bookmarkFromFile(text, page) : undefined}
          onClose={() => dispatch({ type: "reader:close" })}
          onPage={(page) => setReaderPage({ key: readerKey, page })}
          initialPosition={reader.position}
          onPosition={saveReadingPosition}
        /></Suspense>
      )}

      {/* 桌面端和 iPad 上，<input type=file> 都会弹系统自己的文件选择框，不用额外插件。 */}
      <input
        ref={fileInputRef}
        type="file"
        hidden
        accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          // 清掉 value，同一个文件连着选两次也会触发 change。
          event.target.value = "";
          if (picked) void importReadingFile(picked);
        }}
      />

      {/* 放大时抽屉铺满整个窗口，看起来就是主会话页面；会话本身不重挂载，流式输出不会中断。 */}
      <Drawer
        open={activeChild !== undefined}
        onClose={() => dispatch({ type: "child:close" })}
        placement="right"
        size={childExpanded ? "100%" : "min(480px, 100vw)"}
        title={
          childExpanded ? (
            <Button
              type="text"
              size="small"
              icon={<ArrowLeftOutlined />}
              onClick={() => dispatch({ type: "child:close" })}
            >
              返回主会话
            </Button>
          ) : (
            "顺便一提"
          )
        }
        className={childExpanded ? "btw-drawer btw-drawer-expanded" : "btw-drawer"}
        extra={
          childExpanded ? undefined : (
            <Button
              type="text"
              size="small"
              icon={<ExpandOutlined />}
              onClick={() => dispatch({ type: "child:expand", expanded: true })}
            >
              放大
            </Button>
          )
        }
        styles={{ body: { padding: 0, display: "flex", flexDirection: "column" } }}
      >
        {childView}
      </Drawer>

      {sheet?.view === "settings" && (
        <Suspense fallback={<DeferredViewLoading />}><SettingsView
          preferences={preferences}
          capabilities={capabilities}
          hasHistory={history.items.length > 0 || listDrafts().length > 0}
          profile={profileInfo}
          onLogout={onLogout}
          survey={
            capabilities.learning && survey.status !== undefined
              ? {
                  status: survey.status,
                  onOpen: () => dispatch({ type: "survey:open" }),
                }
              : undefined
          }
          onPreferences={onPreferences}
          onClose={() => dispatch({ type: "sheet:close" })}
          onOpenProfile={(focus) =>
            dispatch({ type: "sheet:open", sheet: { view: "profile", focus, from: "settings" } })
          }
          onOpenLearning={
            capabilities.learning
              ? () => {
                  setPractice(undefined);
                  setLearningTab("learning");
                  dispatch({ type: "drawer:open", name: "learning" });
                }
              : undefined
          }
          onOpenNotebook={
            capabilities.learning
              ? () => dispatch({ type: "drawer:open", name: "notebook" })
              : undefined
          }
          onClearHistory={() => void clearHistory()}
          onStudyCleared={() => { setPractice(undefined); refreshLearning(); }}
          focus={settingsFocus}
          onFocusUsed={clearSettingsFocus}
        /></Suspense>
      )}

      {sheet?.view === "profile" && (
        <Suspense fallback={<DeferredViewLoading />}><ProfilePage
          user={user}
          avatarSrc={profileInfo.avatarSrc}
          capabilities={capabilities}
          summary={summary}
          focus={sheet.focus}
          survey={
            capabilities.learning
              ? {
                  status: survey.status,
                  updatedAt: survey.updatedAt,
                  onOpen: () => dispatch({ type: "survey:open" }),
                }
              : undefined
          }
          onClose={() => dispatch({ type: "sheet:close" })}
          onBack={sheetUp ? () => dispatch({ type: "sheet:back" }) : undefined}
          onOpenLearning={(tab) => {
            setPractice(undefined);
            setLearningTab(tab);
            dispatch({ type: "drawer:open", name: "learning" });
          }}
          onOpenNotebook={
            capabilities.learning
              ? () => dispatch({ type: "drawer:open", name: "notebook" })
              : undefined
          }
          onOpenAnswers={
            capabilities.learning
              ? () => dispatch({ type: "sheet:forward", view: "answers" })
              : undefined
          }
          onOpenExams={
            capabilities.learning
              ? () => dispatch({ type: "sheet:forward", view: "exams" })
              : undefined
          }
          onChanged={refreshLearning}
        /></Suspense>
      )}

      {sheet?.view === "answers" && (
        <Suspense fallback={<DeferredViewLoading />}><AnswerHistory
          onClose={() => dispatch({ type: "sheet:close" })}
          onBack={() => dispatch({ type: "sheet:back" })}
          onAsk={(text) => {
            dispatch({ type: "sheet:close" });
            startNew();
            // 指令要进输入框，不能塞进引用槽：否则会被当成「解释这段内容」，模型直接讲答案。
            setPrefill({ id: Date.now(), text, files: [] });
          }}
        /></Suspense>
      )}

      {sheet?.view === "exams" && (
        <Suspense fallback={<DeferredViewLoading />}><ExamHistory
          onClose={() => dispatch({ type: "sheet:close" })}
          onBack={() => dispatch({ type: "sheet:back" })}
          onAsk={(text, examId) => {
            setQuickAsk({ id: newConversationId(), prompt: limitQuote(text), examId });
          }}
        /></Suspense>
      )}

      {/* 从成绩页去了主对话：留一颗按钮，点一下直接回到那场考试的成绩页，
          不再经过真题抽屉，也就不会先闪一下面板。 */}
      {examReturn &&
        !reopenExam &&
        !boardOpen &&
        workspacePage === "chat" &&
        !reader &&
        !sheet &&
        !surveyVisible &&
        !quickAsk && (
          <button type="button" className="exam-return" onClick={() => setReopenExam(examReturn)}>
            <FileDoneOutlined aria-hidden />
            回试卷成绩
          </button>
        )}

      {reopenExam && (
        <Suspense fallback={<DeferredViewLoading />}><ExamSession
          key={reopenExam}
          examId={reopenExam}
          onClose={() => setReopenExam(undefined)}
          onAsk={(text) =>
            setQuickAsk({ id: newConversationId(), prompt: limitQuote(text), examId: reopenExam })
          }
        /></Suspense>
      )}

      {quickAsk && (
        <Suspense fallback={<DeferredViewLoading />}><QuickChat
          key={quickAsk.id}
          sessionId={quickAsk.id}
          prompt={quickAsk.prompt}
          images={quickAsk.images}
          capabilities={capabilities}
          autoRead={preferences.autoRead}
          speechRate={preferences.speechRate}
          sendShortcut={preferences.sendShortcut}
          showThinking={preferences.showThinking}
          thinking={preferences.thinking}
          onThinking={(level) =>
            onPreferences(updatePreferences({ ...preferences, thinking: level }))
          }
          detail={preferences.detail}
          onDetail={(level) => onPreferences(updatePreferences({ ...preferences, detail: level }))}
          getClientContext={contextFor(false)}
          onClose={() => setQuickAsk(undefined)}
          onFullscreen={continueQuick}
        /></Suspense>
      )}

      {surveyVisible && <Suspense fallback={<DeferredViewLoading />}><SurveyFlow onClose={closeSurvey} onAskAI={askAfterSurvey} /></Suspense>}
      </div>
    </TeacherProvider>
  );
}

const TOUCH = isTouchDevice();
/**
 * 启动时读一次，不随系统设置实时变：antd 的 motion 一变，整棵组件树会重新挂载，
 * 对话和画板里正在做的事就丢了。我们自己的动画由样式里的媒体查询实时处理。
 */
const REDUCE_MOTION =
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function App() {
  const [preferences, setPreferences] = useState(getPreferences);
  const dark = useDarkMode(preferences.theme);
  const typeScale = useDynamicType();
  useViewportFit();
  // iPadOS 26 窗口化时给系统窗口按钮让一条（后端把窗口控件样式换成了 unified）。
  useWindowControls();
  const [session, setSession] = useState<StoredSession | null>(() => getSession());
  const [verifying, setVerifying] = useState(() => getSession() !== null);

  // 启动时用本地保存的会话问一次后端：401 就退回登录页；网络暂时不通时保留本地会话，
  // 等接口恢复后各请求若返回 401 再走同一个过期事件。
  useEffect(() => {
    const initial = getSession();
    if (!initial) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    void fetchMe(backendFetch(getConfig), controller.signal)
      .then((user) => {
        if (controller.signal.aborted) return;
        if (user === null) {
          clearSession();
          setSession(null);
          return;
        }
        setSession(saveSession(localStorage, { token: initial.token, user }));
      })
      .catch(() => {
        // 启动时后端不可达：保持本机会话，界面里会显示离线状态。
      })
      .finally(() => {
        clearTimeout(timer);
        if (!controller.signal.aborted) setVerifying(false);
      });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const expired = () => setSession(null);
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  }, []);

  function authenticated(next: StoredSession) {
    const stored = saveSession(localStorage, next);
    setVerifying(false);
    setSession(stored);
  }

  async function logout() {
    await logoutAccount();
    clearSession();
    setSession(null);
  }

  // 首帧的主题 / 字号由 index.html 的内联脚本先写一遍；这里在绘制前跟上 React 的状态，
  // 切换主题时也走 layout effect，避免先画旧色再刷成新色。
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.dataset.font = preferences.fontSize;
  }, [dark, preferences.fontSize]);

  useEffect(openLinksExternally, []);

  // 桌面端不要浏览器自带的右键菜单（刷新、另存为那一套）；输入框里要留着，否则连粘贴都没有。
  useEffect(() => {
    const block = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
    };
    document.addEventListener("contextmenu", block);
    return () => document.removeEventListener("contextmenu", block);
  }, []);

  return (
    <ConfigProvider
      locale={zhCN}
      button={{ autoInsertSpace: false }}
      // 所有 Modal / confirm 默认在视口正中，不贴着顶部。
      modal={{ centered: true }}
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          // 和 App.css 的设计 tokens 对齐：系统蓝、分组背景、圆角刻度、iOS 的两条动效曲线。
          colorPrimary: dark ? "#0a84ff" : "#007aff",
          colorBgLayout: dark ? "#000000" : "#f2f2f7",
          colorBgContainer: dark ? "#1c1c1e" : "#ffffff",
          colorBgElevated: dark ? "#2c2c2e" : "#ffffff",
          colorBorder: dark ? "rgb(235 235 245 / 26%)" : "rgb(60 60 67 / 29%)",
          colorBorderSecondary: dark ? "rgb(235 235 245 / 12%)" : "rgb(60 60 67 / 12%)",
          fontFamily: FONT_FAMILY,
          borderRadius: 12,
          borderRadiusLG: 16,
          borderRadiusSM: 8,
          borderRadiusXS: 6,
          // 曲线和 App.css 的 --ease-out / --ease-in-out 一样，antd 组件和自绘面板走同一种手感。
          motionEaseOut: "cubic-bezier(0.23, 1, 0.32, 1)",
          motionEaseInOut: "cubic-bezier(0.77, 0, 0.175, 1)",
          // 手指点的地方不能比 44pt 小太多。
          ...(TOUCH
            ? { controlHeight: 44, controlHeightSM: 36, controlHeightLG: 52 }
            : {}),
          // 跟随 iOS 的文字大小；系统里开了"减弱动态效果"就关掉 antd 的过渡动画。
          fontSize: Math.round((TOUCH ? 15 : 14) * typeScale),
          motion: !REDUCE_MOTION,
        },
      }}
    >
      <DarkModeContext value={dark}>
        <AntApp className="app-root">
          {verifying ? (
            <div className="auth-screen">
              <LoadingBlock label="正在检查登录状态…" />
            </div>
          ) : session ? (
            <Workspace
              key={session.user.email}
              preferences={preferences}
              onPreferences={setPreferences}
              user={session.user}
              onLogout={() => void logout()}
            />
          ) : (
            <AuthView onAuthenticated={authenticated} />
          )}
        </AntApp>
      </DarkModeContext>
    </ConfigProvider>
  );
}
