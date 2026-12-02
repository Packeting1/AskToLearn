import { ArrowDownOutlined } from "@ant-design/icons";
import { useChat } from "@ai-sdk/react";
import { Alert } from "antd";
import type { FileUIPart, UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";

import { useSelectionQuote } from "../hooks/useSelectionQuote";
import { useSpeaker } from "../hooks/useSpeaker";
import type { Capabilities } from "../lib/api";
import type { ActionName } from "../lib/actions";
import type { Starter } from "../lib/learning";
import { type ClientContext, createTransport, thinkingOptions } from "../lib/chat";
import { MAX_IMAGES, prepareImage } from "../lib/images";
import { type BoardSnapshot, viewBoardOutput } from "../lib/clientTools";
import { describeError } from "../lib/errors";
import type { ConversationSummary } from "../lib/history";
import {
  pendingAskStudent,
  resumeTrigger,
  skipPending,
  textOf,
  toolCallIds,
} from "../lib/messages";
import { MINDMAP_PROMPT, OVERVIEW_PROMPT } from "../lib/overview";
import type { DetailLevel, SendShortcut, ThinkingLevel } from "../lib/prefs";
import {
  LATEST_SNAP_MS,
  distanceFromBottom,
  latestAriaLabel,
  latestLabel,
  newMessagesSince,
  prefersReducedMotion,
  scrollBehavior,
  shouldShowLatest,
  textGrew,
} from "../lib/scrollLatest";
import { AskStudentCard } from "./AskStudentCard";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";
import { type OrganizeAction, OrganizeMenu } from "./OrganizeMenu";
import { SelectionHandles } from "./SelectionHandles";
import { SelectionToolbar } from "./SelectionToolbar";

const SAVE_DELAY_MS = 500;
/** 朗读选中文字时用的假消息 id，和真的消息 id 不会撞。 */
const SELECTION_ID = "selection";

interface ChatViewProps {
  sessionId: string;
  initialMessages: UIMessage[];
  /** 子会话：前 N 条是从主会话继承的上下文，不显示在对话里。 */
  contextCount?: number;
  /** 新开的子会话预填的引用。 */
  initialQuote?: string;
  /** 打开后滚到这条消息并短暂高亮（从笔记本跳回来源）。 */
  scrollToMessageId?: string;
  capabilities: Capabilities;
  autoRead: boolean;
  speechRate: number;
  sendShortcut: SendShortcut;
  showThinking: boolean;
  /** 提问时想要的思考强度，改动记在偏好里，下次启动还在。 */
  thinking: ThinkingLevel;
  onThinking: (level: ThinkingLevel) => void;
  detail: DetailLevel;
  onDetail: (level: DetailLevel) => void;
  /** 顶栏里放「整理」按钮的位置；子会话不传。 */
  organizeSlot?: HTMLElement | null;
  /** 这个会话上挂着的子引用会话（BTW）。 */
  childSessions?: ConversationSummary[];
  onOpenChild?: (id: string) => void;
  /** 选中回答里的文字，新开一个子会话。 */
  onQuoteChild?: (quote: string, messageId: string) => void;
  /** 收藏选中的文字（有的话带上所属消息的 id）；后端不支持笔记本时不传。 */
  onBookmark?: (text: string, messageId?: string) => void;
  /** 空会话时是否显示欢迎语；子会话里不显示。 */
  showWelcome?: boolean;
  /** 把画板发给模型；主会话才传。 */
  onQuoteBoard?: () => Promise<File | undefined>;
  /** 当前画板笔迹的指纹；开了自动附带时，指纹和上次附带的不同才会再附一次。 */
  boardSignature?: string;
  attachBoard?: boolean;
  /** 把画板旁观的提示预填进输入框；`send` 为真时（全屏画板里问 AI）填完直接发出。 */
  prefill?: { id: number; text: string; files: File[]; send?: boolean };
  /** 回答开始和结束时通知外面（画板旁观回答期间不打扰）。 */
  onBusyChange?: (busy: boolean) => void;
  /** 打开时先放进输入框的图片（画板里框选出来的那块）。 */
  initialFiles?: File[];
  /** 挂载后自动发出的第一条提问（复习入口）；只发一次。 */
  autoSend?: string;
  /** 空会话欢迎页上的起手按钮，点击等于发送对应文字。 */
  starters?: Starter[];
  /** 模型调 view_board 时导出画板；没有画板（或画板是空的）就不传 / 返回 undefined。 */
  onViewBoard?: () => Promise<BoardSnapshot | undefined>;
  /** 学生接受了 AI 的建议：打开对应的地方（只调界面已有的入口）。 */
  onAction?: (action: ActionName) => boolean;
  /** 每次请求带给后端的环境：画板、正在读的文件、本地时间。 */
  getClientContext?: () => ClientContext | undefined;
  onPersist: (id: string, messages: UIMessage[]) => void;
}

export function ChatView({
  sessionId,
  initialMessages,
  contextCount = 0,
  initialQuote,
  scrollToMessageId,
  capabilities,
  autoRead,
  speechRate,
  sendShortcut,
  showThinking,
  thinking,
  onThinking,
  detail,
  onDetail,
  organizeSlot,
  childSessions = [],
  onOpenChild = () => {},
  onQuoteChild,
  onBookmark,
  showWelcome = true,
  onQuoteBoard,
  boardSignature = "",
  attachBoard = false,
  prefill,
  onBusyChange,
  initialFiles,
  autoSend,
  starters,
  onViewBoard,
  onAction,
  getClientContext,
  onPersist,
}: ChatViewProps) {
  // useChat 只在挂载时读一次回调，所以会变的东西都经 ref 取最新值。
  const live = useRef({ onViewBoard, getClientContext, thinking, supported: capabilities.thinking });
  useEffect(() => {
    live.current = { onViewBoard, getClientContext, thinking, supported: capabilities.thinking };
  });
  const [readContext] = useState(() => () => live.current.getClientContext?.());
  const [transport] = useState(() => createTransport(readContext));
  /** 已经触发过续跑的工具调用：模型要是一个字都没回，同一个结果不能再触发一遍，免得请求不停地发。 */
  const [resumed] = useState(() => new Set<string>());
  /** 打开会话时就已经在的工具调用。 */
  const [restoredTools] = useState(() => toolCallIds(initialMessages));

  // 每次换会话都重新挂载（key 是会话 id），所以 id 和初始消息只在挂载时读取一次；
  // id 同时是后端派发 OpenCode 会话的依据，继续旧会话时保持不变。
  const { messages, sendMessage, setMessages, addToolOutput, status, stop, error, clearError } =
    useChat({
      id: sessionId,
      messages: initialMessages,
      transport,
      sendAutomaticallyWhen: ({ messages: current }) => {
        const trigger = resumeTrigger(current);
        if (trigger === undefined || resumed.has(trigger)) return false;
        resumed.add(trigger);
        return true;
      },
      onToolCall: ({ toolCall }) => {
        if (toolCall.toolName === "view_board") void submitBoard(toolCall.toolCallId);
      },
    });

  function answerTool(tool: string, toolCallId: string, output: unknown) {
    const { thinking: level, supported } = live.current;
    // 续跑的那次请求也要带上这一条选的思考强度。
    void addToolOutput({ tool, toolCallId, output, options: thinkingOptions(level, supported) });
  }

  async function submitBoard(toolCallId: string) {
    let snapshot: BoardSnapshot | undefined;
    try {
      snapshot = await live.current.onViewBoard?.();
    } catch {
      // 导出失败按画板是空的交回去，别让这一轮卡住。
    }
    answerTool("view_board", toolCallId, viewBoardOutput(snapshot));
  }
  const [speechError, setSpeechError] = useState<string>();
  const [quote, setQuote] = useState<string | undefined>(initialQuote);
  const {
    state: speaking,
    speak,
    begin,
    push,
    end,
    stop: stopSpeaking,
    prime,
    setRate,
  } = useSpeaker(setSpeechError);

  useEffect(() => setRate(speechRate), [setRate, speechRate]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // 要跳到某条消息时不能一上来就贴底，否则会把它滚走。
  const stickRef = useRef(scrollToMessageId === undefined);
  // 「回到最新」：离开底部才浮出来；离开时记下最后一条消息，用来数新消息 / 发现还有内容在长。
  const [latest, setLatest] = useState(false);
  const [fresh, setFresh] = useState({ count: 0, grew: false });
  const latestShownRef = useRef(false);
  const anchorRef = useRef<{ id: string; chars: number } | null>(null);
  /** 滚动事件用 rAF 合并成一帧一次，长对话滚动时不会每个事件都重渲染。 */
  const scrollFrame = useRef(0);
  /** 点完按钮到真正滚到底之前，别把这次滚动当成"用户又往上翻了"。 */
  const snappingRef = useRef(false);
  const snapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // 聊天区在触屏上不用系统选区（iOS 的菜单会和操作条叠在一起），长按选词、拖圆点加长。
  const { pending, dismiss } = useSelectionQuote(scrollRef, { touch: "handles" });

  const busy = status === "submitted" || status === "streaming";
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);

  /** 按当前滚动位置更新贴底状态和「回到最新」的显隐；在 rAF 里跑，滚动时不每帧重渲染。 */
  function syncScrollPosition() {
    const element = scrollRef.current;
    if (!element) return;
    const reserved = inputRef.current?.offsetHeight ?? 0;
    const away = shouldShowLatest(distanceFromBottom(element), reserved);
    // 刚点了按钮、平滑滚动还没到底：仍然算贴底，别把按钮又浮出来。
    if (away && snappingRef.current) {
      stickRef.current = true;
      return;
    }
    snappingRef.current = false;
    stickRef.current = !away;
    if (away === latestShownRef.current) return;
    latestShownRef.current = away;
    if (away) {
      const last = visible[visible.length - 1];
      anchorRef.current = last ? { id: last.id, chars: textOf(last).length } : null;
    } else {
      anchorRef.current = null;
      setFresh({ count: 0, grew: false });
    }
    setLatest(away);
  }

  function onScroll() {
    if (scrollFrame.current) return;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0;
      syncScrollPosition();
    });
  }

  useEffect(
    () => () => {
      cancelAnimationFrame(scrollFrame.current);
      clearTimeout(snapTimer.current);
    },
    [],
  );

  /** 回到最新：恢复贴底、收起按钮；系统开了减弱动态效果时不平滑滚。 */
  function scrollToLatest() {
    const element = scrollRef.current;
    snappingRef.current = true;
    clearTimeout(snapTimer.current);
    snapTimer.current = setTimeout(() => {
      snappingRef.current = false;
    }, LATEST_SNAP_MS);
    stickRef.current = true;
    latestShownRef.current = false;
    anchorRef.current = null;
    setLatest(false);
    setFresh({ count: 0, grew: false });
    const behavior = scrollBehavior(prefersReducedMotion());
    if (endRef.current) endRef.current.scrollIntoView({ block: "end", behavior });
    else if (element) element.scrollTop = element.scrollHeight;
  }

  // 手动点「画板」附过的指纹也记下来，所以自动附带不会把同一块画板再发一遍。
  const sentBoard = useRef("");
  const boardRef = useRef({ signature: boardSignature, exportBoard: onQuoteBoard });
  useEffect(() => {
    boardRef.current = { signature: boardSignature, exportBoard: onQuoteBoard };
  });
  async function exportBoard(): Promise<File | undefined> {
    const { signature, exportBoard: exporter } = boardRef.current;
    const file = await exporter?.();
    if (file) sentBoard.current = signature;
    return file;
  }
  const autoBoard =
    attachBoard && onQuoteBoard
      ? async () => (boardRef.current.signature === sentBoard.current ? undefined : exportBoard())
      : undefined;

  // 输入区浮在消息上面（毛玻璃），把它的高度告诉消息区，末尾才不会被盖住。
  useEffect(() => {
    const input = inputRef.current;
    const chat = input?.parentElement;
    if (!input || !chat) return;
    const observer = new ResizeObserver(() => {
      chat.style.setProperty("--input-h", `${input.offsetHeight}px`);
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, []);

  // 贴底时跟着新内容滚动；用户往上翻看时不打断。
  useEffect(() => {
    if (stickRef.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  // 自动朗读只读这次新生成的回答：打开历史会话时不重读以前的回答。
  const [restored] = useState(
    () =>
      new Set(initialMessages.filter((message) => message.role === "assistant").map((m) => m.id)),
  );
  const spoken = useRef(new Set<string>());
  /** 用户手动停掉的回答，流式更新时不要自己又接着读。 */
  const skipped = useRef(new Set<string>());
  /** 这一轮回答要读出来，不管自动朗读开没开（语音概览）；下一次发送就清掉。 */
  const forceRead = useRef(false);
  /** 正在跟着生成节奏喂文字的那条回答。 */
  const feeding = useRef<{ id: string; chars: number } | null>(null);

  // 生成过程中就开始逐句朗读，不等整段写完；生成结束后把剩下的读完。
  useEffect(() => {
    if (!(autoRead || forceRead.current) || !capabilities.tts) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant") return;
    if (restored.has(last.id) || skipped.current.has(last.id)) return;
    const text = textOf(last);
    const generating = status === "submitted" || status === "streaming";

    if (generating) {
      if (!text) return;
      if (feeding.current?.id !== last.id) {
        if (spoken.current.has(last.id)) return;
        feeding.current = { id: last.id, chars: 0 };
        begin(last.id);
      }
      const active = feeding.current;
      if (active && text.length > active.chars) {
        push(text.slice(active.chars));
        active.chars = text.length;
      }
      return;
    }

    const active = feeding.current;
    const wasFeeding = active !== null && active.id === last.id;
    if (wasFeeding && active && text.length > active.chars) push(text.slice(active.chars));
    if (wasFeeding) feeding.current = null;

    if (status !== "ready") {
      if (wasFeeding) end();
      return;
    }
    if (wasFeeding) {
      spoken.current.add(last.id);
      end();
    } else if (!spoken.current.has(last.id)) {
      spoken.current.add(last.id);
      speak(last.id, text);
    }
  }, [autoRead, capabilities.tts, messages, status, restored, begin, push, end, speak]);

  // 生成结束后把整段会话存到本机；流式过程中不写，免得每来几个字就落一次盘。
  const savedRef = useRef<UIMessage[]>(initialMessages);
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    if (busy || messages === savedRef.current) return;
    const timer = window.setTimeout(() => {
      savedRef.current = messages;
      onPersist(sessionId, messages);
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [busy, messages, onPersist, sessionId]);

  // 切换会话或关掉窗口时，先把还在生成的那段存下来，再中止请求。
  const latestRef = useRef({ stop, onPersist });
  useEffect(() => {
    latestRef.current = { stop, onPersist };
  }, [stop, onPersist]);
  useEffect(
    () => () => {
      latestRef.current.stop();
      if (messagesRef.current !== savedRef.current) {
        savedRef.current = messagesRef.current;
        latestRef.current.onPersist(sessionId, messagesRef.current);
      }
    },
    [sessionId],
  );

  /**
   * 用户主动打断朗读（点停止、开始录音、发新消息）：记下这条，流式更新时别自动接着读。
   */
  function interruptSpeech() {
    const id = speaking?.id ?? feeding.current?.id;
    if (id) skipped.current.add(id);
    feeding.current = null;
    stopSpeaking();
  }

  function readMessage(id: string, markdown: string) {
    spoken.current.add(id);
    skipped.current.delete(id);
    feeding.current = null;
    speak(id, markdown);
  }

  function send(text: string, images: FileUIPart[] = [], { speak: force = false } = {}) {
    clearError();
    // 发新消息就是回到最新：贴底、收起按钮，接下来的流式回答继续跟着滚。
    snappingRef.current = false;
    clearTimeout(snapTimer.current);
    stickRef.current = true;
    latestShownRef.current = false;
    anchorRef.current = null;
    setLatest(false);
    setFresh({ count: 0, grew: false });
    forceRead.current = force;
    setSpeechError(undefined);
    interruptSpeech();
    // 没答的题和询问算跳过。直接改消息、不走 addToolOutput，免得它触发自动续跑，只发学生这一条。
    const settled = skipPending(messagesRef.current);
    if (settled !== messagesRef.current) setMessages(settled);
    // 自动朗读时没有用户手势可用，所以趁点击发送（或点建议词）的这一刻解锁播放器，iPad 的 Safari 才不会拦。
    if ((autoRead || force) && capabilities.tts) prime();
    const options = thinkingOptions(thinking, capabilities.thinking);
    if (images.length === 0) void sendMessage({ text }, options);
    else if (text) void sendMessage({ text, files: images }, options);
    else void sendMessage({ files: images }, options);
  }

  // 延后到定时器里发：StrictMode 会先挂载再卸载再挂载，卸载时的清理会 stop() 刚发出的请求，
  // 定时器在清理里被取消，只有最后一次挂载的那个会真的发。
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  const autoSent = useRef(false);
  useEffect(() => {
    if (!autoSend) return;
    const timer = window.setTimeout(() => {
      if (autoSent.current) return;
      autoSent.current = true;
      sendRef.current(autoSend);
    });
    return () => window.clearTimeout(timer);
  }, [autoSend]);

  // 全屏画板里「问 AI」：带着画板图直接走 send 的完整流程（停朗读、跳过没答的题、解锁播放器）。
  const prefilledSend = useRef<number>(undefined);
  useEffect(() => {
    if (!prefill?.send || prefilledSend.current === prefill.id) return;
    prefilledSend.current = prefill.id;
    void (async () => {
      let images: FileUIPart[] = [];
      try {
        images = await Promise.all(
          prefill.files.slice(0, MAX_IMAGES).map((file) => prepareImage(file)),
        );
      } catch {
        // 图没压出来也要把话发出去。
      }
      // 这张图就是画板：记下指纹，自动附带不要把它再发一遍。
      if (images.length > 0) sentBoard.current = boardRef.current.signature;
      sendRef.current(prefill.text, images);
    })();
  }, [prefill]);

  function organize(action: OrganizeAction) {
    if (action === "mindmap") send(MINDMAP_PROMPT);
    else send(OVERVIEW_PROMPT, [], { speak: true });
  }

  function speakSelection(text: string) {
    if (speaking?.id === SELECTION_ID) stopSpeaking();
    else speak(SELECTION_ID, text);
  }

  const branchTarget = pending?.messageId;
  // 子会话里前 contextCount 条是继承来的上下文，不在抽屉里显示。
  const visible = contextCount > 0 ? messages.slice(contextCount) : messages;
  const asking = pendingAskStudent(visible);

  const hasAnswer = visible.some((message) => message.role === "assistant");

  // 离开底部期间来了新消息、或者同一条回答还在长：按钮上给一句提示。
  // 不做已读未读，回到最新就清掉；流式每个字都变，所以只在结论变了才写 state。
  useEffect(() => {
    if (!latest) return;
    const anchor = anchorRef.current;
    if (!anchor) return;
    const count = newMessagesSince(
      visible.map((message) => message.id),
      anchor.id,
    );
    const last = visible[visible.length - 1];
    const grew =
      last !== undefined && last.id === anchor.id && textGrew(textOf(last).length, anchor.chars);
    setFresh((prev) => (prev.count === count && prev.grew === grew ? prev : { count, grew }));
  }, [latest, visible]);

  return (
    <div className="chat">
      <OrganizeMenu
        slot={organizeSlot ?? null}
        disabled={busy || !hasAnswer}
        tts={capabilities.tts}
        onPick={organize}
      />
      <div
        className="chat-scroll"
        ref={scrollRef}
        onScroll={onScroll}
      >
        <div className="chat-column">
          <MessageList
            messages={visible}
            status={status}
            capabilities={capabilities}
            speaking={speaking}
            showThinking={showThinking}
            childSessions={childSessions}
            onSpeak={readMessage}
            onStopSpeak={interruptSpeech}
            onOpenChild={onOpenChild}
            onToolOutput={(tool, output) => answerTool(tool.name, tool.key, output)}
            onAction={onAction}
            restoredToolIds={restoredTools}
            showWelcome={showWelcome}
            scrollToMessageId={scrollToMessageId}
            starters={starters}
            onStart={(text) => send(text)}
            endRef={endRef}
          />
          {error && (
            <Alert
              className="chat-alert"
              type="error"
              showIcon
              closable
              title={`出错了：${describeError(error)}`}
              afterClose={clearError}
            />
          )}
          {speechError && (
            <Alert
              className="chat-alert"
              type="warning"
              showIcon
              closable
              title={`朗读失败：${speechError}`}
              afterClose={() => setSpeechError(undefined)}
            />
          )}
        </div>
      </div>

      {latest && visible.length > 0 && (
        <button
          type="button"
          className="scroll-latest"
          aria-label={latestAriaLabel(fresh.count, fresh.grew)}
          onClick={scrollToLatest}
        >
          <ArrowDownOutlined aria-hidden />
          {fresh.count === 0 && fresh.grew && <span className="scroll-latest-dot" aria-hidden />}
          <span>{latestLabel(fresh.count)}</span>
        </button>
      )}

      <div className="chat-input" ref={inputRef}>
        {pending && (
          <SelectionToolbar
            pending={pending}
            dismiss={dismiss}
            reading={speaking?.id === SELECTION_ID}
            onRead={speakSelection}
            onQuote={setQuote}
            onBookmark={onBookmark && ((text) => onBookmark(text, branchTarget))}
            onBranch={
              branchTarget && onQuoteChild ? (text) => onQuoteChild(text, branchTarget) : undefined
            }
          />
        )}
        <SelectionHandles pending={pending} />
        <div className="chat-column">
          {asking && (
            <AskStudentCard
              key={asking.key}
              tool={asking}
              onAnswer={(output) => answerTool(asking.name, asking.key, output)}
            />
          )}
          <Composer
            busy={busy}
            capabilities={capabilities}
            quote={quote}
            sendShortcut={sendShortcut}
            thinking={thinking}
            onThinkingChange={onThinking}
            detail={detail}
            onDetailChange={onDetail}
            onQuoteChange={setQuote}
            onSend={send}
            onStop={() => void stop()}
            onVoiceStart={interruptSpeech}
            onQuoteBoard={onQuoteBoard && exportBoard}
            onAutoBoard={autoBoard}
            prefill={prefill?.send ? undefined : prefill}
            initialFiles={initialFiles}
          />
        </div>
      </div>
    </div>
  );
}
