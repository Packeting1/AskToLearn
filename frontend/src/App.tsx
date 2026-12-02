import {
  ArrowLeftOutlined,
  ExpandOutlined,
  FileTextOutlined,
  HighlightOutlined,
  MenuOutlined,
} from "@ant-design/icons";
import { App as AntApp, Badge, Button, ConfigProvider, Drawer, theme } from "antd";
import type { UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";

import { BankPanel } from "./components/BankPanel";
import { BoardPanel } from "./components/BoardPanel";
import { ConversationPanel } from "./components/ConversationPanel";
import { ChatView } from "./components/ChatView";
import { FileViewer } from "./components/FileViewer";
import { LearningPanel } from "./components/LearningPanel";
import { NotebookPanel } from "./components/NotebookPanel";
import { ProfilePage } from "./components/ProfilePage";
import { AnswerHistory } from "./components/profile/AnswerHistory";
import { ExamHistory } from "./components/profile/ExamHistory";
import { SettingsView } from "./components/SettingsView";
import { SurveyFlow } from "./components/survey/SurveyFlow";
import { useCapabilities } from "./hooks/useCapabilities";
import { DarkModeContext, useDarkMode } from "./hooks/useDarkMode";
import { useChildSessions } from "./hooks/useChildSessions";
import { useDynamicType } from "./hooks/useDynamicType";
import { useHistory } from "./hooks/useHistory";
import { useLearningSummary } from "./hooks/useLearningSummary";
import { useStableCallback } from "./hooks/useStableCallback";
import { useSurveyStatus } from "./hooks/useSurveyStatus";
import { useViewportFit } from "./hooks/useViewportFit";
import { useWindowWidth } from "./hooks/useWindowWidth";
import {
  type BackendConfig,
  checkHealth,
  getConfig,
  hasSavedConfig,
  updateConfig,
} from "./lib/backend";
import { type Stroke, boardAnchorId, boardImage, boardSignature } from "./lib/board";
import { boardReference } from "./lib/boardReference";
import { type BoardSaver, createBoardSaver } from "./lib/boardSave";
import { type BoardStore, openBoardStore } from "./lib/boardStore";
import { escapeAction } from "./lib/boardView";
import { clientContext } from "./lib/chat";
import type { BoardSnapshot } from "./lib/clientTools";
import { fileId } from "./lib/fileId";
import { type ChildAnchor, type ConversationSummary, newConversationId } from "./lib/history";
import { toBase64 } from "./lib/images";
import { generateAnalysis } from "./lib/insights";
import { openLinksExternally } from "./lib/links";
import { type LearningTab, profileCard, reviewPrompt, starters } from "./lib/learning";
import { textOf } from "./lib/messages";
import { type BookmarkSource, addBookmark, fileSource, quizPrompt } from "./lib/notebook";
import {
  type BoardMode,
  type Preferences,
  effectiveBoardMode,
  getPreferences,
  updatePreferences,
} from "./lib/prefs";
import { isIOSDevice, isTouchDevice } from "./lib/platform";
import { limitQuote } from "./lib/quote";
import { SURVEY_PROMPT, shouldAutoOpen } from "./lib/survey";

const HEALTH_INTERVAL_MS = 15_000;
/** 窗口至少这么宽才常驻侧栏；iPad 竖屏、台前调度的小窗口走抽屉。 */
const SIDEBAR_MIN_WIDTH = 768;
/** 侧栏 280 + 画板 392 之后，对话区还剩 400 左右才并排；再窄画板就浮在对话上面。 */
const BOARD_DOCK_MIN_WIDTH = 1100;

const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif';

interface Session {
  id: string;
  messages: UIMessage[];
  /** 新建后自动发出的第一条提问（开始复习）。 */
  autoSend?: string;
  /** 新建后先放进输入框的引用（不自动发送）。 */
  quote?: string;
  /** 打开后滚到这条消息（从笔记本跳回来源）。 */
  scrollTo?: string;
}

/** 正在打开的子会话；有值时右侧抽屉（或放大后的主区域）显示它。 */
interface ActiveChild {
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

function useBackendOnline(config: BackendConfig): boolean | undefined {
  // 连同检查的是哪个地址一起记下，换了地址就不再沿用上一个地址的结果。
  const [checked, setChecked] = useState<{ config: BackendConfig; ok: boolean }>();

  useEffect(() => {
    const controller = new AbortController();
    const check = () => {
      void checkHealth(config, controller.signal).then((ok) => {
        if (!controller.signal.aborted) setChecked({ config, ok });
      });
    };
    check();
    const timer = setInterval(check, HEALTH_INTERVAL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [config]);

  return checked?.config === config ? checked.ok : undefined;
}

function Workspace({
  preferences,
  onPreferences,
}: {
  preferences: Preferences;
  onPreferences: (preferences: Preferences) => void;
}) {
  // iPad 上不能运行后端，首次启动必须先填写服务器地址。
  const [firstRun, setFirstRun] = useState(() => isIOSDevice() && !hasSavedConfig(localStorage));
  const [config, setConfig] = useState(getConfig);
  /** 个人资料是从哪儿进来的；答题记录 / 试卷历史返回时要原样带回。 */
  type ProfileBack = { focus?: "memory"; from?: "settings" };
  /** 设置和个人资料共用一个整屏面板；两者可以互相进入。 */
  const [sheet, setSheet] = useState<
    | { view: "settings" }
    | ({ view: "profile" } & ProfileBack)
    | { view: "answers"; back?: ProfileBack }
    | { view: "exams"; back?: ProfileBack }
    | undefined
  >(() => (firstRun ? { view: "settings" } : undefined));
  /** 全屏问卷：首启自动弹，或者从设置、个人资料里自己进。 */
  const [surveyOpen, setSurveyOpen] = useState(false);
  const [session, setSession] = useState<Session>(() => ({
    id: newConversationId(),
    messages: [],
  }));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [learningOpen, setLearningOpen] = useState(false);
  /** 「我的学习」当前页签；个人资料里的错题本入口直接落到错题本。 */
  const [learningTab, setLearningTab] = useState<LearningTab>("learning");
  const [notebookOpen, setNotebookOpen] = useState(false);
  const [bankOpen, setBankOpen] = useState(false);
  /** 错题本「再批一次」：打开题库并预填这道题的作答。 */
  const [bankTarget, setBankTarget] = useState<{ questionId: string; text: string }>();
  const { message } = AntApp.useApp();
  const [activeChild, setActiveChild] = useState<ActiveChild>();
  /** 子会话放大到主区域显示。 */
  const [childExpanded, setChildExpanded] = useState(false);
  /** 画板（侧滑手写板）是否展开，笔迹按会话分开存。 */
  const [boardOpen, setBoardOpen] = useState(false);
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
  /** 正在阅读的文件（PDF / Word / 图片）。key 每打开一次加一：重新打开同一个文件也要当成新的一份。 */
  const [reader, setReader] = useState<{ file: File; key: number }>();
  const readerFile = reader?.file;
  const readerKey = reader?.key;
  /** 这个文件的内容标识和已有的子会话；key 对不上说明还是上一份文件的结果。 */
  const [fileInfo, setFileInfo] = useState<{
    key: number;
    id: string;
    sessions: ConversationSummary[];
  }>();
  const readerInfo = fileInfo?.key === readerKey ? fileInfo : undefined;
  /** 阅读器里当前主要可见的 PDF 页；key 对不上说明是上一份文件的页码。 */
  const [readerPage, setReaderPage] = useState<{ key: number | undefined; page: number }>();
  /** 顶栏里「整理」按钮的落脚处，由当前主会话的 ChatView 往里放。 */
  const [organizeSlot, setOrganizeSlot] = useState<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileButtonRef = useRef<HTMLButtonElement>(null);
  const boardButtonRef = useRef<HTMLButtonElement>(null);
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
  // 还没有任何答案、也没点过「以后再说」：直接进问卷。问卷不挡着提问，右上角随时能退出。
  const surveyVisible =
    surveyOpen ||
    shouldAutoOpen(capabilities.learning, survey.status, preferences.surveyDismissed);
  const history = useHistory();
  const { children: loadChildren, byFile: loadByFile, saveChild, has: hasConversation } = history;
  /** 当前主会话上挂着的子引用会话（BTW），显示成回答末尾的小气泡。 */
  const { items: childSessions, refresh: refreshChildren } = useChildSessions(
    session.id,
    loadChildren,
  );
  const width = useWindowWidth();
  const wide = width >= SIDEBAR_MIN_WIDTH;
  const dockBoard = width >= BOARD_DOCK_MIN_WIDTH;
  // 窄窗口里侧边本来就铺满，直接按全屏摆；不改写偏好，回到宽窗口还是原来的模式。
  const boardMode: BoardMode = effectiveBoardMode(preferences.boardMode, wide);
  const boardFull = boardOpen && boardMode === "full";

  const setBoardMode = useCallback(
    (next: BoardMode) => {
      onPreferences(updatePreferences({ ...getPreferences(), boardMode: next }));
    },
    [onPreferences],
  );
  const toggleBoardMode = useCallback(() => {
    setBoardMode(getPreferences().boardMode === "full" ? "side" : "full");
  }, [setBoardMode]);
  const closeBoard = useCallback(() => {
    boardSaver.current?.flush();
    setBoardOpen(false);
  }, []);

  // 外接键盘（妙控键盘）上按 Esc：先关阅读器；全屏画板先退回侧边，侧边才关掉。
  const overlayOpen = boardOpen || readerFile !== undefined;
  const modalOpen = sheet !== undefined || activeChild !== undefined || surveyOpen;
  useEffect(() => {
    if (!overlayOpen || modalOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const action = escapeAction({
        readerOpen: Boolean(readerFile),
        boardOpen,
        full: wide && preferences.boardMode === "full",
      });
      if (action === "reader") setReader(undefined);
      else if (action === "side") setBoardMode("side");
      else if (action === "close") closeBoard();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    overlayOpen,
    modalOpen,
    readerFile,
    boardOpen,
    wide,
    preferences.boardMode,
    setBoardMode,
    closeBoard,
  ]);

  // 浮层关掉后，读屏和键盘的焦点回到打开它的按钮，不要掉到页面最前面。
  const closedOverlay = useRef<"board" | "file" | undefined>(undefined);
  useEffect(() => {
    if (readerFile) closedOverlay.current = "file";
    else if (boardOpen) closedOverlay.current = "board";
  }, [boardOpen, readerFile]);
  const wasOverlayOpen = useRef(false);
  useEffect(() => {
    if (wasOverlayOpen.current && !overlayOpen && document.activeElement === document.body) {
      (closedOverlay.current === "file" ? fileButtonRef : boardButtonRef).current?.focus();
    }
    wasOverlayOpen.current = overlayOpen;
  }, [overlayOpen]);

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
    void fileId(readerFile)
      .then(async (id) => ({ key: readerKey, id, sessions: await loadByFile(id) }))
      .then((info) => {
        if (active) setFileInfo(info);
      });
    return () => {
      active = false;
    };
  }, [readerFile, readerKey, loadByFile]);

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
    if (!stored?.anchor) return;
    setChildExpanded(false);
    setActiveChild({
      id: stored.id,
      messages: stored.messages,
      contextCount: stored.contextCount ?? 0,
      anchor: stored.anchor,
      parentId: stored.parentId,
      quote: stored.anchor.kind === "message" ? stored.anchor.quote : undefined,
    });
  }

  function startDraft(draft: Omit<ActiveChild, "id">) {
    setChildExpanded(false);
    setActiveChild({ id: newConversationId(), ...draft });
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
        .then(() =>
          setActiveChild((current) =>
            current && current.id === id ? { ...current, messages } : current,
          ),
        );
    },
    [saveChild, loadByFile, refreshChildren, refreshLearning],
  );

  /** 画板里框选的那块开子会话：图片先进输入框，提问之后才建记录。 */
  function askFromBoard(file: File) {
    boardSaver.current?.flush();
    setBoardOpen(false);
    draftChild(boardAnchorId(session.id), { files: [file] });
  }

  /** 文件里选中的文字、框选的一块（扫描页、图片）开子会话；阅读器留在下面，抽屉关掉就回到原来的位置。 */
  async function askFromFile(extra: { quote?: string; files?: File[] }) {
    const file = readerFile;
    if (!file) return;
    // 内容标识是异步算的，图快一点选完就问时还没算好，这里现算一次。
    const anchor: ChildAnchor = {
      kind: "file",
      fileId: readerInfo?.id ?? (await fileId(file)),
      name: file.name,
    };
    startDraft({ messages: [], contextCount: 0, anchor, ...extra });
  }

  /** 打开文件时收起画板：两块浮层同时出现会挡住内容。 */
  function openReader(picked: File) {
    boardSaver.current?.flush();
    setBoardOpen(false);
    setReader((current) => ({ file: picked, key: (current?.key ?? 0) + 1 }));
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
    });

  /** 画板开出来的子会话没有对应消息，气泡不会出现在回答里，改在画板底部列出来。 */
  const fromBoard = useCallback(
    (item: ConversationSummary) =>
      item.anchor?.kind === "message" && item.anchor.messageId === boardAnchorId(session.id),
    [session.id],
  );

  /** 换会话前把抽屉、子会话、画板、阅读器都收起来。 */
  function resetViews() {
    boardSaver.current?.flush();
    setPrefill(undefined);
    setDrawerOpen(false);
    setActiveChild(undefined);
    setChildExpanded(false);
    setBoardOpen(false);
    setReader(undefined);
  }

  function startNew(autoSend?: string, quote?: string) {
    setSession({ id: newConversationId(), messages: [], autoSend, quote });
    resetViews();
  }

  // 做成稳定引用：题库面板的取数 effect 依赖它，内联箭头会让每次渲染都中止重取。
  const clearBankTarget = useCallback(() => setBankTarget(undefined), []);

  /** 离开问卷：记下「以后再说」，之后只能从设置或个人资料里进。 */
  function closeSurvey() {
    setSurveyOpen(false);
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
  async function bookmark(text: string, source?: BookmarkSource) {
    try {
      await addBookmark(text, source);
      void message.success("已收藏");
    } catch (error) {
      void message.error(error instanceof Error ? error.message : "收藏失败");
    }
  }

  /** 来源会话在本机时切过去并滚到那条消息；子会话（BTW）照常开抽屉。 */
  async function openSource(source: BookmarkSource) {
    const stored = await history.load(source.conversation_id);
    if (!stored) return;
    setNotebookOpen(false);
    if (stored.anchor) {
      await openChild(stored.id);
      return;
    }
    resetViews();
    setSession({ id: stored.id, messages: stored.messages, scrollTo: source.message_id ?? undefined });
  }

  /** 读文件时的选区没有会话可回，来源记成这份文件。 */
  async function bookmarkFromFile(text: string) {
    if (!readerFile) return;
    const id = readerInfo?.id ?? (await fileId(readerFile));
    await bookmark(text, fileSource(id, readerFile.name));
  }

  async function openConversation(id: string) {
    resetViews();
    if (id === session.id) return;
    const stored = await history.load(id);
    if (stored) setSession({ id: stored.id, messages: stored.messages });
  }

  async function deleteConversation(id: string) {
    deleted.current.add(id);
    boardSaver.current?.flush();
    await history.remove(id);
    void (await boardStore()).clear(id);
    setActiveChild(undefined);
    setChildExpanded(false);
    if (id === session.id) startNew();
  }

  async function clearHistory() {
    deleted.current.add(session.id);
    boardSaver.current?.flush();
    await history.clear();
    void (await boardStore()).clearAll();
    startNew();
  }

  const card = profileCard(summary.goal, summary.examDaysLeft);
  const panel = (
    <ConversationPanel
      items={history.items}
      activeId={session.id}
      hasMore={history.hasMore}
      loadingMore={history.loadingMore}
      onNew={() => startNew()}
      onSelect={(id) => void openConversation(id)}
      onRename={(id, next) => void history.rename(id, next)}
      onDelete={(id) => void deleteConversation(id)}
      onLoadMore={history.loadMore}
      profile={{
        ...card,
        onOpen: () => {
          setDrawerOpen(false);
          setSheet({ view: "profile" });
        },
      }}
      learning={
        capabilities.learning
          ? {
              dueCount: summary.dueCount,
              onOpen: () => {
                setDrawerOpen(false);
                setLearningOpen(true);
              },
            }
          : undefined
      }
      onOpenNotebook={
        capabilities.learning
          ? () => {
              setDrawerOpen(false);
              // 清掉上一次的跳转目标，再点同一条来源才会重新滚动。
              setSession((current) => ({ ...current, scrollTo: undefined }));
              setNotebookOpen(true);
            }
          : undefined
      }
      onOpenBank={
        capabilities.bank
          ? () => {
              setDrawerOpen(false);
              setBankOpen(true);
            }
          : undefined
      }
      onOpenSettings={() => {
        setDrawerOpen(false);
        setSheet({ view: "settings" });
      }}
    />
  );

  const status = online === undefined ? "检查连接…" : online ? "已连接" : "无法连接";
  const badge = online === undefined ? "processing" : online ? "success" : "error";
  const boardSessions = useMemo(() => childSessions.filter(fromBoard), [childSessions, fromBoard]);

  // BoardPanel 是 memo 的：回答流式输出时 App 每一帧都重渲染，这些回调必须引用不变。
  const onOpenChild = useStableCallback((id: string) => void openChild(id));
  const onAskBoard = useStableCallback((file: File) => askFromBoard(file));
  const getQuestion = useStableCallback(lastQuestion);
  const getReference = useStableCallback(() => {
    const messages = latest.current?.id === session.id ? latest.current.messages : session.messages;
    return boardReference(messages);
  });
  const onAskNote = useStableCallback((file: File, text: string) => {
    setPrefill({ id: Date.now(), text, files: [file] });
    // 预填进输入框：全屏时看不到输入框，先退回侧边；窄窗口没有侧边，直接收起来。
    setBoardMode("side");
    if (!wide) closeBoard();
  });
  const onAskAI = useStableCallback((file: File, text: string) => {
    setPrefill({ id: Date.now(), text, files: [file], send: true });
    // 回答在主会话里流出来，画板退回侧边才看得见；窄窗口没有侧边，直接收起来。
    setBoardMode("side");
    if (!wide) closeBoard();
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
              void bookmark(text, {
                conversation_id: activeChild.id,
                message_id: messageId ?? null,
                title: activeChild.anchor.kind === "file" ? activeChild.anchor.name : `${title} · 顺便一提`,
              })
          : undefined
      }
      getClientContext={contextFor(false)}
      onPersist={persistChildMessages}
    />
  ) : null;

  return (
    <div className={boardFull ? "shell board-fullscreen" : "shell"}>
      {wide ? (
        <aside className="sidebar" inert={boardFull}>
          {panel}
        </aside>
      ) : (
        <Drawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          placement="left"
          size={290}
          closable={false}
          styles={{ body: { padding: 0 } }}
        >
          {panel}
        </Drawer>
      )}

      {/* 画板浮在右边，窗口够宽时给主区域留出位置，免得盖住输入框；全屏时下面保持挂载但不可见、不可聚焦。 */}
      <main
        className={boardOpen && boardMode === "side" && dockBoard ? "main board-docked" : "main"}
        inert={boardFull}
      >
        <header className={wide ? "topbar" : "topbar topbar-compact"}>
          {!wide && (
            <Button
              type="text"
              icon={<MenuOutlined />}
              aria-label="会话列表"
              onClick={() => setDrawerOpen(true)}
            />
          )}
          <span className="topbar-title">{title}</span>
          <span ref={setOrganizeSlot} className="topbar-slot" />
          <Button
            type="text"
            ref={fileButtonRef}
            icon={<FileTextOutlined />}
            aria-label="打开文件"
            onClick={() => fileInputRef.current?.click()}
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
              setReader(undefined);
              if (boardOpen) closeBoard();
              else setBoardOpen(true);
            }}
          >
            画板
          </Button>
          <Badge status={badge} text={status} className="topbar-status" />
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
          onBookmark={
            capabilities.learning
              ? (text, messageId) =>
                  void bookmark(text, {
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
          )}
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
          onPersist={persist}
        />
      </main>

      {boardOpen && (
        <BoardPanel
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
          onAskNote={onAskNote}
          mode={boardMode}
          canToggleMode={wide}
          onToggleMode={toggleBoardMode}
          getReference={getReference}
          onAskAI={onAskAI}
          onClose={closeBoard}
        />
      )}

      {reader && (
        <FileViewer
          key={reader.key}
          file={reader.file}
          sessions={readerInfo?.sessions ?? []}
          onOpenChild={(id) => void openChild(id)}
          onQuoteText={(text) => void askFromFile({ quote: text })}
          onQuoteImage={(cropped) => void askFromFile({ files: [cropped] })}
          onBookmark={capabilities.learning ? (text) => void bookmarkFromFile(text) : undefined}
          onClose={() => setReader(undefined)}
          onPage={(page) => setReaderPage({ key: readerKey, page })}
        />
      )}

      {/* 桌面端和 iPad 上，<input type=file> 都会弹系统自己的文件选择框，不用额外插件。 */}
      <input
        ref={fileInputRef}
        type="file"
        hidden
        accept=".pdf,.docx,.doc,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          // 清掉 value，同一个文件连着选两次也会触发 change。
          event.target.value = "";
          if (picked) openReader(picked);
        }}
      />

      {/* 放大时抽屉铺满整个窗口，看起来就是主会话页面；会话本身不重挂载，流式输出不会中断。 */}
      <Drawer
        open={activeChild !== undefined}
        onClose={() => {
          setChildExpanded(false);
          setActiveChild(undefined);
        }}
        placement="right"
        size={childExpanded ? "100%" : "min(480px, 100vw)"}
        title={
          childExpanded ? (
            <Button
              type="text"
              size="small"
              icon={<ArrowLeftOutlined />}
              onClick={() => {
                setChildExpanded(false);
                setActiveChild(undefined);
              }}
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
              onClick={() => setChildExpanded(true)}
            >
              放大
            </Button>
          )
        }
        styles={{ body: { padding: 0, display: "flex", flexDirection: "column" } }}
      >
        {childView}
      </Drawer>

      {capabilities.learning && (
        <NotebookPanel
          open={notebookOpen}
          onClose={() => setNotebookOpen(false)}
          onAsk={(text) => {
            setNotebookOpen(false);
            startNew(undefined, limitQuote(text));
          }}
          onQuiz={(text) => {
            setNotebookOpen(false);
            startNew(quizPrompt(text));
          }}
          onOpenSource={(source) => void openSource(source)}
          hasConversation={hasConversation}
        />
      )}

      {capabilities.bank && (
        <BankPanel
          open={bankOpen}
          onClose={() => setBankOpen(false)}
          onAsk={(text) => {
            setBankOpen(false);
            startNew(undefined, limitQuote(text));
          }}
          onBookmark={capabilities.learning ? (text) => void bookmark(text) : undefined}
          target={bankTarget}
          onTargetUsed={clearBankTarget}
          vision={capabilities.vision}
          embedding={capabilities.embedding}
        />
      )}

      {capabilities.learning && (
        <LearningPanel
          open={learningOpen}
          tab={learningTab}
          onTabChange={setLearningTab}
          onClose={() => setLearningOpen(false)}
          onReview={(names) => {
            setLearningOpen(false);
            startNew(reviewPrompt(names));
          }}
          onAsk={(text) => {
            setLearningOpen(false);
            startNew(text);
          }}
          onOpenProfile={() => {
            setLearningOpen(false);
            setSheet({ view: "profile" });
          }}
          onRegrade={(questionId, text) => {
            setLearningOpen(false);
            setBankTarget({ questionId, text });
            setBankOpen(true);
          }}
          onChanged={refreshLearning}
        />
      )}

      {sheet?.view === "settings" && (
        <SettingsView
          config={config}
          preferences={preferences}
          capabilities={capabilities}
          online={online}
          hint={
            firstRun
              ? "请输入服务器上后端的地址，例如 http://192.168.1.10:8000"
              : undefined
          }
          hasHistory={history.items.length > 0}
          profile={card}
          survey={
            capabilities.learning && survey.status !== undefined
              ? {
                  status: survey.status,
                  onOpen: () => {
                    setSheet(undefined);
                    setSurveyOpen(true);
                  },
                }
              : undefined
          }
          onSaveConfig={(next) => {
            setConfig(updateConfig(next));
            // 首次启动填完地址就直接回到对话，不用再点一次关闭。
            if (firstRun) {
              setFirstRun(false);
              setSheet(undefined);
            }
          }}
          onPreferences={onPreferences}
          onClose={() => setSheet(undefined)}
          onOpenProfile={(focus) => setSheet({ view: "profile", focus, from: "settings" })}
          onOpenLearning={
            capabilities.learning
              ? () => {
                  setSheet(undefined);
                  setLearningTab("learning");
                  setLearningOpen(true);
                }
              : undefined
          }
          onOpenNotebook={
            capabilities.learning
              ? () => {
                  setSheet(undefined);
                  setNotebookOpen(true);
                }
              : undefined
          }
          onClearHistory={() => void clearHistory()}
        />
      )}

      {sheet?.view === "profile" && (
        <ProfilePage
          capabilities={capabilities}
          summary={summary}
          focus={sheet.focus}
          survey={
            capabilities.learning
              ? {
                  status: survey.status,
                  updatedAt: survey.updatedAt,
                  onOpen: () => {
                    setSheet(undefined);
                    setSurveyOpen(true);
                  },
                }
              : undefined
          }
          onClose={() => setSheet(undefined)}
          onBack={sheet.from === "settings" ? () => setSheet({ view: "settings" }) : undefined}
          onOpenSettings={
            sheet.from === "settings" ? undefined : () => setSheet({ view: "settings" })
          }
          onOpenLearning={(tab) => {
            setSheet(undefined);
            setLearningTab(tab);
            setLearningOpen(true);
          }}
          onOpenNotebook={
            capabilities.learning
              ? () => {
                  setSheet(undefined);
                  setNotebookOpen(true);
                }
              : undefined
          }
          onOpenAnswers={
            capabilities.learning
              ? () => setSheet({ view: "answers", back: { focus: sheet.focus, from: sheet.from } })
              : undefined
          }
          onOpenExams={
            capabilities.learning
              ? () => setSheet({ view: "exams", back: { focus: sheet.focus, from: sheet.from } })
              : undefined
          }
          onChanged={refreshLearning}
        />
      )}

      {sheet?.view === "answers" && (
        <AnswerHistory
          onClose={() => setSheet(undefined)}
          onBack={() => setSheet({ view: "profile", ...(sheet.back ?? {}) })}
          onAsk={(text) => {
            setSheet(undefined);
            startNew();
            // 指令要进输入框，不能塞进引用槽：否则会被当成「解释这段内容」，模型直接讲答案。
            setPrefill({ id: Date.now(), text, files: [] });
          }}
        />
      )}

      {sheet?.view === "exams" && (
        <ExamHistory
          onClose={() => setSheet(undefined)}
          onBack={() => setSheet({ view: "profile", ...(sheet.back ?? {}) })}
        />
      )}

      {surveyVisible && <SurveyFlow onClose={closeSurvey} onAskAI={askAfterSurvey} />}
    </div>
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

  useEffect(() => {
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
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          // 系统蓝、系统灰和大圆角，跟 iOS 的控件保持一致。
          colorPrimary: dark ? "#0a84ff" : "#007aff",
          colorBgLayout: dark ? "#000000" : "#f2f2f7",
          colorBgContainer: dark ? "#1c1c1e" : "#ffffff",
          colorBgElevated: dark ? "#2c2c2e" : "#ffffff",
          fontFamily: FONT_FAMILY,
          borderRadius: 12,
          borderRadiusLG: 16,
          borderRadiusSM: 8,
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
          <Workspace preferences={preferences} onPreferences={setPreferences} />
        </AntApp>
      </DarkModeContext>
    </ConfigProvider>
  );
}
