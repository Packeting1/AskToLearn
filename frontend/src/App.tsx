import { useChat } from "@ai-sdk/react";
import type { FileUIPart, UIMessage } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";

import "./App.css";
import { Composer } from "./components/Composer";
import { Markdown } from "./components/Markdown";
import { Settings } from "./components/Settings";
import { useCapabilities } from "./hooks/useCapabilities";
import { useSpeaker } from "./hooks/useSpeaker";
import {
  type BackendConfig,
  checkHealth,
  getConfig,
  hasSavedConfig,
  updateConfig,
} from "./lib/backend";
import { transport } from "./lib/chat";
import { describeError } from "./lib/errors";
import { isIOSDevice } from "./lib/platform";

const HEALTH_INTERVAL_MS = 15_000;

const SUGGESTIONS = [
  "用通俗的话解释一下泰勒公式，并举一个例子",
  "极限 lim(x→0) (sin x − x)/x³ 怎么求？",
  "考研英语长难句分析有什么通用方法？",
];

function hasText(message: UIMessage): boolean {
  return message.parts.some((part) => part.type === "text" && part.text !== "");
}

function useBackendOnline(config: BackendConfig): boolean | undefined {
  const [online, setOnline] = useState<boolean>();

  useEffect(() => {
    const controller = new AbortController();
    const check = () => {
      void checkHealth(config, controller.signal).then((ok) => {
        if (!controller.signal.aborted) setOnline(ok);
      });
    };
    check();
    const timer = setInterval(check, HEALTH_INTERVAL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [config]);

  return online;
}

export default function App() {
  // iPad 上不能运行后端，首次启动必须先填写服务器地址。
  const [firstRun, setFirstRun] = useState(() => isIOSDevice() && !hasSavedConfig(localStorage));
  const [config, setConfig] = useState(getConfig);
  const [settingsOpen, setSettingsOpen] = useState(firstRun);
  const [speechError, setSpeechError] = useState<string>();
  const endRef = useRef<HTMLDivElement>(null);

  const { messages, sendMessage, status, stop, error, clearError, setMessages } = useChat({
    transport,
  });
  const online = useBackendOnline(config);
  const capabilities = useCapabilities(config, online);
  const reportSpeechError = useCallback((message: string) => setSpeechError(message), []);
  const speaker = useSpeaker(reportSpeechError);
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  function send(text: string, images: FileUIPart[] = []) {
    clearError();
    setSpeechError(undefined);
    speaker.stop();
    if (images.length === 0) void sendMessage({ text });
    else if (text) void sendMessage({ text, files: images });
    else void sendMessage({ files: images });
  }

  function newConversation() {
    stop();
    speaker.stop();
    clearError();
    setSpeechError(undefined);
    setMessages([]);
  }

  const statusText = online === undefined ? "检查连接…" : online ? "已连接" : "无法连接后端";
  const statusClass = online === undefined ? "checking" : online ? "online" : "offline";
  const lastMessage = messages[messages.length - 1];
  const lastId = lastMessage?.id;
  // 模型先"思考"再回答：思考内容不显示，这段时间助手消息还没有文字，只显示提示。
  const waiting = busy && !(lastMessage?.role === "assistant" && hasText(lastMessage));

  return (
    <div className="app">
      <header className="topbar">
        <h1>AskToLearn</h1>
        <span className={`status ${statusClass}`}>{statusText}</span>
        <div className="spacer" />
        <button className="secondary" onClick={newConversation} disabled={messages.length === 0}>
          新对话
        </button>
        <button className="secondary" onClick={() => setSettingsOpen(true)}>
          设置
        </button>
      </header>

      <main className="messages">
        {messages.length === 0 ? (
          <div className="empty">
            <p>遇到不会的题目，直接问我。</p>
            <div className="suggestions">
              {SUGGESTIONS.map((text) => (
                <button key={text} className="secondary" onClick={() => send(text)} disabled={busy}>
                  {text}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message) => {
            const answerText = message.parts
              .map((part) => (part.type === "text" ? part.text : ""))
              .join("\n\n");
            if (message.role === "assistant" && !hasText(message)) return null;
            const streaming = status === "streaming" && message.id === lastId;
            const speaking = speaker.state?.id === message.id ? speaker.state.phase : undefined;
            return (
              <article key={message.id} className={`message ${message.role}`}>
                {message.parts.map((part, index) => {
                  if (part.type === "file" && part.mediaType.startsWith("image/")) {
                    return (
                      <img
                        key={index}
                        className="user-image"
                        src={part.url}
                        alt={part.filename ?? "图片"}
                      />
                    );
                  }
                  if (part.type !== "text") return null;
                  return message.role === "user" ? (
                    <p key={index} className="user-text">
                      {part.text}
                    </p>
                  ) : (
                    <Markdown key={index} final={part.state !== "streaming"}>
                      {part.text}
                    </Markdown>
                  );
                })}
                {message.role === "assistant" && capabilities.tts && !streaming && answerText && (
                  <div className="message-actions">
                    <button
                      className="secondary small"
                      onClick={() =>
                        speaking ? speaker.stop() : speaker.speak(message.id, answerText)
                      }
                    >
                      {speaking === "loading" ? "合成中…（点击取消）" : speaking ? "停止朗读" : "朗读"}
                    </button>
                  </div>
                )}
              </article>
            );
          })
        )}
        {waiting && <p className="hint">思考中…</p>}
        {error && (
          <p className="error" role="alert">
            出错了：{describeError(error)}
          </p>
        )}
        {speechError && (
          <p className="error" role="alert">
            朗读失败：{speechError}
          </p>
        )}
        <div ref={endRef} />
      </main>

      <Composer busy={busy} capabilities={capabilities} onSend={send} onStop={() => void stop()} />

      {settingsOpen && (
        <Settings
          config={config}
          hint={firstRun ? "请输入服务器上后端的地址，例如 http://192.168.1.10:8000" : undefined}
          onClose={() => setSettingsOpen(false)}
          onSave={(next) => {
            setConfig(updateConfig(next));
            setFirstRun(false);
            setSettingsOpen(false);
          }}
        />
      )}
    </div>
  );
}
