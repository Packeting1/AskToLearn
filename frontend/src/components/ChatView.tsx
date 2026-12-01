import {
  BranchesOutlined,
  CopyOutlined,
  MessageOutlined,
  PauseCircleOutlined,
  SoundOutlined,
} from "@ant-design/icons";
import { useChat } from "@ai-sdk/react";
import { Alert, App as AntApp, Button } from "antd";
import type { FileUIPart, UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";

import { useSelectionQuote } from "../hooks/useSelectionQuote";
import { useSpeaker } from "../hooks/useSpeaker";
import type { Capabilities } from "../lib/api";
import { thinkingOptions, transport } from "../lib/chat";
import { legacyCopy } from "../lib/clipboard";
import { describeError } from "../lib/errors";
import type { ConversationSummary } from "../lib/history";
import { textOf } from "../lib/messages";
import type { SendShortcut, ThinkingLevel } from "../lib/prefs";
import { Composer } from "./Composer";
import { MessageList } from "./MessageList";

const STICK_THRESHOLD_PX = 120;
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
  capabilities: Capabilities;
  autoRead: boolean;
  speechRate: number;
  sendShortcut: SendShortcut;
  showThinking: boolean;
  /** 提问时想要的思考强度，改动记在偏好里，下次启动还在。 */
  thinking: ThinkingLevel;
  onThinking: (level: ThinkingLevel) => void;
  /** 这个会话上挂着的子引用会话（BTW）。 */
  childSessions?: ConversationSummary[];
  onOpenChild?: (id: string) => void;
  /** 选中回答里的文字，新开一个子会话。 */
  onQuoteChild?: (quote: string, messageId: string) => void;
  /** 空会话时是否显示欢迎语；子会话里不显示。 */
  showWelcome?: boolean;
  /** 把画板发给模型；主会话才传。 */
  onQuoteBoard?: () => Promise<File | undefined>;
  /** 打开时先放进输入框的图片（画板里框选出来的那块）。 */
  initialFiles?: File[];
  onPersist: (id: string, messages: UIMessage[]) => void;
}

export function ChatView({
  sessionId,
  initialMessages,
  contextCount = 0,
  initialQuote,
  capabilities,
  autoRead,
  speechRate,
  sendShortcut,
  showThinking,
  thinking,
  onThinking,
  childSessions = [],
  onOpenChild = () => {},
  onQuoteChild,
  showWelcome = true,
  onQuoteBoard,
  initialFiles,
  onPersist,
}: ChatViewProps) {
  // 每次换会话都重新挂载（key 是会话 id），所以 id 和初始消息只在挂载时读取一次；
  // id 同时是后端派发 OpenCode 会话的依据，继续旧会话时保持不变。
  const { messages, sendMessage, status, stop, error, clearError } = useChat({
    id: sessionId,
    messages: initialMessages,
    transport,
  });
  const [speechError, setSpeechError] = useState<string>();
  const [quote, setQuote] = useState<string | undefined>(initialQuote);
  const { message } = AntApp.useApp();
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
  const stickRef = useRef(true);
  const { pending, dismiss } = useSelectionQuote(scrollRef);

  const busy = status === "submitted" || status === "streaming";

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
  /** 正在跟着生成节奏喂文字的那条回答。 */
  const feeding = useRef<{ id: string; chars: number } | null>(null);

  // 生成过程中就开始逐句朗读，不等整段写完；生成结束后把剩下的读完。
  useEffect(() => {
    if (!autoRead || !capabilities.tts) return;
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

  function send(text: string, images: FileUIPart[] = []) {
    clearError();
    setSpeechError(undefined);
    interruptSpeech();
    // 自动朗读时没有用户手势可用，所以趁点击发送（或点建议词）的这一刻解锁播放器，iPad 的 Safari 才不会拦。
    if (autoRead && capabilities.tts) prime();
    const options = thinkingOptions(thinking, capabilities.thinking);
    if (images.length === 0) void sendMessage({ text }, options);
    else if (text) void sendMessage({ text, files: images }, options);
    else void sendMessage({ files: images }, options);
  }

  function takeQuote(text: string) {
    setQuote(text);
    finishSelection();
  }

  /** 操作条消失，同时收掉浏览器里的选区。 */
  function finishSelection() {
    dismiss();
    window.getSelection()?.removeAllRanges();
  }

  function copySelection(text: string) {
    finishSelection();
    const write = navigator.clipboard?.writeText(text);
    if (write) {
      void write
        .then(() => message.success("已复制"))
        .catch(() => message.warning(legacyCopy(text) ? "已复制" : "复制失败，用 Ctrl+C 复制吧"));
      return;
    }
    if (!legacyCopy(text)) message.warning("复制失败，用 Ctrl+C 复制吧");
    else message.success("已复制");
  }

  function speakSelection(text: string) {
    if (speaking?.id === SELECTION_ID) stopSpeaking();
    else speak(SELECTION_ID, text);
    finishSelection();
  }

  // 子会话里前 contextCount 条是继承来的上下文，不在抽屉里显示。
  const visible = contextCount > 0 ? messages.slice(contextCount) : messages;

  return (
    <div className="chat">
      <div
        className="chat-scroll"
        ref={scrollRef}
        onScroll={() => {
          const element = scrollRef.current;
          if (!element) return;
          // 底部留给输入区的那块空白不算"离开底部"。
          const below = element.scrollHeight - element.scrollTop - element.clientHeight;
          stickRef.current = below < STICK_THRESHOLD_PX + (inputRef.current?.offsetHeight ?? 0);
        }}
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
            showWelcome={showWelcome}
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

      <div className="chat-input" ref={inputRef}>
        {pending && (
          <div
            className={pending.docked ? "selection-toolbar docked" : "selection-toolbar"}
            style={pending.docked ? undefined : { top: pending.top, left: pending.left }}
            // 点工具条不能把选区弄丢，所以按下时就拦下来。
            onPointerDown={(event) => event.preventDefault()}
            onMouseDown={(event) => event.preventDefault()}
          >
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined />}
              onClick={() => copySelection(pending.quote)}
            >
              复制
            </Button>
            <Button
              type="text"
              size="small"
              icon={speaking?.id === SELECTION_ID ? <PauseCircleOutlined /> : <SoundOutlined />}
              onClick={() => speakSelection(pending.quote)}
            >
              {speaking?.id === SELECTION_ID ? "停止" : "朗读"}
            </Button>
            <Button
              type="text"
              size="small"
              icon={<MessageOutlined />}
              onClick={() => takeQuote(pending.quote)}
            >
              引用
            </Button>
            {pending.messageId && onQuoteChild && (
              <Button
                type="text"
                size="small"
                icon={<BranchesOutlined />}
                onClick={() => {
                  const { quote: text, messageId } = pending;
                  finishSelection();
                  if (messageId) onQuoteChild(text, messageId);
                }}
              >
                子引用
              </Button>
            )}
          </div>
        )}
        <div className="chat-column">
          <Composer
            busy={busy}
            capabilities={capabilities}
            quote={quote}
            sendShortcut={sendShortcut}
            thinking={thinking}
            onThinkingChange={onThinking}
            onQuoteChange={setQuote}
            onSend={send}
            onStop={() => void stop()}
            onVoiceStart={interruptSpeech}
            onQuoteBoard={onQuoteBoard}
            initialFiles={initialFiles}
          />
        </div>
      </div>
    </div>
  );
}
