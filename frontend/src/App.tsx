import {
  ArrowLeftOutlined,
  ExpandOutlined,
  FileTextOutlined,
  HighlightOutlined,
  MenuOutlined,
} from "@ant-design/icons";
import { App as AntApp, Badge, Button, ConfigProvider, Drawer, theme } from "antd";
import type { UIMessage } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";
import "./App.css";

import { BoardPanel } from "./components/BoardPanel";
import { ConversationPanel } from "./components/ConversationPanel";
import { ChatView } from "./components/ChatView";
import { FileViewer } from "./components/FileViewer";
import { SettingsModal } from "./components/SettingsModal";
import { useCapabilities } from "./hooks/useCapabilities";
import { DarkModeContext, useDarkMode } from "./hooks/useDarkMode";
import { useDynamicType } from "./hooks/useDynamicType";
import { useHistory } from "./hooks/useHistory";
import { useViewportFit } from "./hooks/useViewportFit";
import { useWindowWidth } from "./hooks/useWindowWidth";
import {
  type BackendConfig,
  checkHealth,
  getConfig,
  hasSavedConfig,
  updateConfig,
} from "./lib/backend";
import { type Stroke, boardAnchorId, boardImage } from "./lib/board";
import { type BoardStore, openBoardStore } from "./lib/boardStore";
import { fileAnchorId } from "./lib/fileViewer";
import { type ConversationSummary, newConversationId } from "./lib/history";
import { openLinksExternally } from "./lib/links";
import { type Preferences, getPreferences, updatePreferences } from "./lib/prefs";
import { isIOSDevice, isTouchDevice } from "./lib/platform";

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
  const [settingsOpen, setSettingsOpen] = useState(firstRun);
  const [session, setSession] = useState<Session>(() => ({
    id: newConversationId(),
    messages: [],
  }));
  const [drawerOpen, setDrawerOpen] = useState(false);
  /** 当前主会话上挂着的子引用会话（BTW），显示成正文里的小气泡。 */
  const [childSessions, setChildSessions] = useState<ConversationSummary[]>([]);
  /** 正在打开的子会话；有值时右侧抽屉（或放大后的主区域）显示它。 */
  const [activeChild, setActiveChild] = useState<{
    id: string;
    messages: UIMessage[];
    contextCount: number;
    quote?: string;
    /** 从画板框选开出来的子会话：先放进输入框的图片。 */
    files?: File[];
    /** 挂回主会话要用的信息：第一次提问时才会真的建记录。 */
    parentId: string;
    messageId: string;
  }>();
  /** 子会话放大到主区域显示。 */
  const [childExpanded, setChildExpanded] = useState(false);
  /** 画板（侧滑手写板）是否展开，笔迹按会话分开存。 */
  const [boardOpen, setBoardOpen] = useState(false);
  // 记着笔迹属于哪个会话：换会话后、新笔迹还没读回来之前，不能拿旧会话的笔迹去画、去存。
  const [boardState, setBoardState] = useState<{ id: string; strokes: Stroke[] }>(() => ({
    id: session.id,
    strokes: [],
  }));
  const boardStrokes = boardState.id === session.id ? boardState.strokes : [];
  /** 正在阅读的文件（PDF / Word / 图片）。 */
  const [readerFile, setReaderFile] = useState<File>();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileButtonRef = useRef<HTMLButtonElement>(null);
  const boardButtonRef = useRef<HTMLButtonElement>(null);
  const boardStoreRef = useRef<Promise<BoardStore> | null>(null);
  const boardStore = useCallback(() => {
    boardStoreRef.current ??= openBoardStore();
    return boardStoreRef.current;
  }, []);

  const online = useBackendOnline(config);
  const capabilities = useCapabilities(config, online);
  const history = useHistory();
  const width = useWindowWidth();
  const wide = width >= SIDEBAR_MIN_WIDTH;
  const dockBoard = width >= BOARD_DOCK_MIN_WIDTH;

  // 外接键盘（妙控键盘）上按 Esc 收起画板或阅读器；弹窗、抽屉开着时 Esc 归它们。
  const overlayOpen = boardOpen || readerFile !== undefined;
  const modalOpen = settingsOpen || activeChild !== undefined;
  useEffect(() => {
    if (!overlayOpen || modalOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setReaderFile(undefined);
      setBoardOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlayOpen, modalOpen]);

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
  // 会话内容在生成结束后由 ChatView 交回来，这里统一写进本机历史。
  const persist = useCallback(
    (id: string, messages: UIMessage[]) => {
      if (deleted.current.has(id)) return;
      void save(id, messages);
    },
    [save],
  );

  const title = history.items.find((item) => item.id === session.id)?.title ?? "新对话";

  const loadChildren = history.children;
  useEffect(() => {
    let active = true;
    void loadChildren(session.id).then((items) => {
      if (active) setChildSessions(items);
    });
    return () => {
      active = false;
    };
  }, [loadChildren, session.id]);

  // 一个会话一块画板，换会话就换成那一块。
  useEffect(() => {
    let active = true;
    const id = session.id;
    void boardStore()
      .then((store) => store.load(id))
      .then((strokes) => {
        if (active) setBoardState({ id, strokes });
      });
    return () => {
      active = false;
    };
  }, [boardStore, session.id]);

  const updateBoard = useCallback(
    (strokes: Stroke[]) => {
      setBoardState({ id: session.id, strokes });
      void boardStore().then((store) => store.save(session.id, strokes));
    },
    [boardStore, session.id],
  );

  /** 打开一个已经存在的子会话（BTW）。 */
  async function openChild(id: string) {
    const stored = await history.load(id);
    if (!stored) return;
    setChildExpanded(false);
    setActiveChild({
      id: stored.id,
      messages: stored.messages,
      contextCount: stored.contextCount ?? 0,
      quote: stored.anchor?.quote,
      parentId: stored.parentId ?? session.id,
      messageId: stored.anchor?.messageId ?? "",
    });
  }

  /**
   * 选中回答里的一段话，开一个子会话草稿：带上主会话到这一刻为止的全部消息当上下文，
   * 之后主会话怎么聊都不再进这个子会话。提问之前不落库，也就不会在主会话里留气泡。
   */
  function quoteInChild(quote: string, messageId: string) {
    setChildExpanded(false);
    setActiveChild({
      id: newConversationId(),
      messages: session.messages,
      contextCount: session.messages.length,
      quote,
      parentId: session.id,
      messageId,
    });
  }

  const persistChild = history.saveChild;
  const refreshChildren = history.children;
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
      void persistChild(id, messages, {
        parentId: child.parentId,
        anchor: { messageId: child.messageId, quote: child.quote ?? "" },
        contextCount: child.contextCount,
      })
        .then(() => refreshChildren(session.id).then(setChildSessions))
        .then(() =>
          setActiveChild((current) =>
            current && current.id === id ? { ...current, messages } : current,
          ),
        );
    },
    [persistChild, refreshChildren, session.id],
  );

  /** 画板里框选的那块开子会话：图片先进输入框，提问之后才建记录。 */
  function askFromBoard(file: File) {
    setBoardOpen(false);
    setChildExpanded(false);
    setActiveChild({
      id: newConversationId(),
      messages: session.messages,
      contextCount: session.messages.length,
      parentId: session.id,
      messageId: boardAnchorId(session.id),
      files: [file],
    });
  }

  /** 文件里选中的文字开子会话：锚点用文件名 + 大小，重开同一份文件还能找回这些子会话。 */
  function askFileText(text: string) {
    if (!readerFile) return;
    const anchor = fileAnchorId(readerFile.name, readerFile.size);
    setReaderFile(undefined);
    setChildExpanded(false);
    setActiveChild({
      id: newConversationId(),
      messages: session.messages,
      contextCount: session.messages.length,
      quote: text,
      parentId: session.id,
      messageId: anchor,
    });
  }

  /** 文件里框选的一块（扫描页、图片）开子会话：图片先进输入框。 */
  function askFileImage(cropped: File) {
    if (!readerFile) return;
    const anchor = fileAnchorId(readerFile.name, readerFile.size);
    setReaderFile(undefined);
    setChildExpanded(false);
    setActiveChild({
      id: newConversationId(),
      messages: session.messages,
      contextCount: session.messages.length,
      parentId: session.id,
      messageId: anchor,
      files: [cropped],
    });
  }

  /** 打开文件时收起画板：两块浮层同时出现会挡住内容。 */
  function openReader(picked: File) {
    setBoardOpen(false);
    setReaderFile(picked);
  }

  /** 清空画板：笔迹删掉，用这块画板开的子会话也一起删。 */
  const clearBoard = useCallback(async () => {
    setBoardState({ id: session.id, strokes: [] });
    await (await boardStore()).clear(session.id);
    const anchorId = boardAnchorId(session.id);
    const opened = (await refreshChildren(session.id)).filter(
      (item) => item.anchor?.messageId === anchorId,
    );
    await Promise.all(opened.map((item) => history.remove(item.id)));
    setChildSessions(await refreshChildren(session.id));
    setActiveChild((current) =>
      current && opened.some((item) => item.id === current.id) ? undefined : current,
    );
  }, [boardStore, history, refreshChildren, session.id]);

  function startNew() {
    setSession({ id: newConversationId(), messages: [] });
    setDrawerOpen(false);
    setActiveChild(undefined);
    setChildExpanded(false);
    setBoardOpen(false);
    setReaderFile(undefined);
  }

  async function openConversation(id: string) {
    setDrawerOpen(false);
    setActiveChild(undefined);
    setChildExpanded(false);
    setBoardOpen(false);
    setReaderFile(undefined);
    if (id === session.id) return;
    const stored = await history.load(id);
    if (stored) setSession({ id: stored.id, messages: stored.messages });
  }

  async function deleteConversation(id: string) {
    deleted.current.add(id);
    await history.remove(id);
    void (await boardStore()).clear(id);
    setActiveChild(undefined);
    setChildExpanded(false);
    if (id === session.id) startNew();
  }

  async function clearHistory() {
    deleted.current.add(session.id);
    await history.clear();
    void (await boardStore()).clearAll();
    startNew();
  }

  const panel = (
    <ConversationPanel
      items={history.items}
      activeId={session.id}
      hasMore={history.hasMore}
      loadingMore={history.loadingMore}
      onNew={startNew}
      onSelect={(id) => void openConversation(id)}
      onRename={(id, next) => void history.rename(id, next)}
      onDelete={(id) => void deleteConversation(id)}
      onLoadMore={history.loadMore}
      onOpenSettings={() => {
        setDrawerOpen(false);
        setSettingsOpen(true);
      }}
    />
  );

  const status = online === undefined ? "检查连接…" : online ? "已连接" : "无法连接";
  const badge = online === undefined ? "processing" : online ? "success" : "error";
  // 画板开出来的子会话没有对应消息，气泡不会出现在正文里，改在画板底部列出来。
  const boardSessions = childSessions.filter(
    (item) => item.anchor?.messageId === boardAnchorId(session.id),
  );
  // 文件里开的子会话同理，列在阅读器标题栏。
  const readerAnchor = readerFile ? fileAnchorId(readerFile.name, readerFile.size) : "";
  const fileSessions = childSessions.filter((item) => item.anchor?.messageId === readerAnchor);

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
      showWelcome={false}
      initialFiles={activeChild.files}
      onPersist={persistChildMessages}
    />
  ) : null;

  return (
    <div className="shell">
      {wide ? (
        <aside className="sidebar">{panel}</aside>
      ) : (
        <Drawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          placement="left"
          width={290}
          closable={false}
          styles={{ body: { padding: 0 } }}
        >
          {panel}
        </Drawer>
      )}

      {/* 画板浮在右边，窗口够宽时给主区域留出位置，免得盖住输入框。 */}
      <main className="main" style={{ paddingRight: boardOpen && dockBoard ? 392 : 0 }}>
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
              setReaderFile(undefined);
              setBoardOpen((open) => !open);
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
          childSessions={childSessions}
          onOpenChild={(id) => void openChild(id)}
          onQuoteChild={(quote, messageId) => quoteInChild(quote, messageId)}
          onQuoteBoard={() => boardImage(boardStrokes, { width: 840 })}
          onPersist={persist}
        />
      </main>

      {boardOpen && (
        <BoardPanel
          strokes={boardStrokes}
          sessions={boardSessions}
          onOpenChild={(id) => void openChild(id)}
          onStrokes={updateBoard}
          onClear={() => void clearBoard()}
          onAskBoard={askFromBoard}
          onClose={() => setBoardOpen(false)}
        />
      )}

      {readerFile && (
        <FileViewer
          key={`${readerFile.name}:${readerFile.size}`}
          file={readerFile}
          sessions={fileSessions}
          onOpenChild={(id) => void openChild(id)}
          onQuoteText={askFileText}
          onQuoteImage={askFileImage}
          onClose={() => setReaderFile(undefined)}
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
        width={childExpanded ? "100%" : "min(480px, 100vw)"}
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

      {settingsOpen && (
        <SettingsModal
          config={config}
          preferences={preferences}
          hint={
            firstRun
              ? "请输入服务器上后端的地址，例如 http://192.168.1.10:8000"
              : undefined
          }
          hasHistory={history.items.length > 0}
          onClearHistory={() => void clearHistory()}
          onClose={() => setSettingsOpen(false)}
          onSave={(nextConfig, nextPreferences) => {
            setConfig(updateConfig(nextConfig));
            onPreferences(updatePreferences(nextPreferences));
            setFirstRun(false);
            setSettingsOpen(false);
          }}
        />
      )}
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
