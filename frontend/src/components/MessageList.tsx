import {
  BulbOutlined,
  LoadingOutlined,
  PauseCircleOutlined,
  ReadOutlined,
  SoundOutlined,
} from "@ant-design/icons";
import { Bubble, Prompts, Sources, Welcome } from "@ant-design/x";
import { Button, Tooltip } from "antd";
import type { ChatStatus, UIMessage } from "ai";
import type { RefObject } from "react";

import type { Capabilities } from "../lib/api";
import { hasReasoning, hasText, imagesOf, sourcesOf, textOf } from "../lib/messages";
import { splitQuote } from "../lib/quote";
import type { SpeakerState } from "../hooks/useSpeaker";
import { Markdown } from "./Markdown";
import { Thinking } from "./Thinking";

const SUGGESTIONS = [
  "用通俗的话解释一下泰勒公式，并举一个例子",
  "极限 lim(x→0) (sin x − x)/x³ 怎么求？",
  "考研英语长难句分析有什么通用方法？",
];

interface MessageListProps {
  messages: UIMessage[];
  status: ChatStatus;
  capabilities: Capabilities;
  speaking: SpeakerState | null;
  /** 是否显示模型的思考过程（设置里可以关）。 */
  showThinking: boolean;
  onSpeak: (id: string, markdown: string) => void;
  onStopSpeak: () => void;
  onSuggestion: (text: string) => void;
  endRef: RefObject<HTMLDivElement | null>;
}

function UserContent({ message }: { message: UIMessage }) {
  const { quote, question } = splitQuote(textOf(message));
  const images = imagesOf(message);
  return (
    <div className="question">
      {images.length > 0 && (
        <div className="question-images">
          {images.map((image, index) => (
            <img key={index} src={image.url} alt={image.filename ?? "图片"} />
          ))}
        </div>
      )}
      {quote && <blockquote className="question-quote">{quote}</blockquote>}
      {question && <div className="question-text">{question}</div>}
    </div>
  );
}

function EmptyState({ onSuggestion }: { onSuggestion: (text: string) => void }) {
  return (
    <div className="welcome">
      <Welcome
        icon={<ReadOutlined className="welcome-icon" />}
        title="遇到不会的题目，直接问我"
        description="文字、语音、拍照都可以；回答会边生成边显示，需要时可以朗读。"
      />
      <Prompts
        vertical
        items={SUGGESTIONS.map((text, index) => ({
          key: String(index),
          icon: <BulbOutlined />,
          label: text,
        }))}
        onItemClick={({ data }) => onSuggestion(SUGGESTIONS[Number(data.key)])}
      />
    </div>
  );
}

export function MessageList({
  messages,
  status,
  capabilities,
  speaking,
  showThinking,
  onSpeak,
  onStopSpeak,
  onSuggestion,
  endRef,
}: MessageListProps) {
  const last = messages[messages.length - 1];
  const busy = status === "submitted" || status === "streaming";
  // 模型先"思考"再回答。思考内容开着显示时，它自己就是进度提示；
  // 没开、或者思考内容还没到时，这段时间助手消息还没有文字，只显示"思考中…"。
  const lastHasContent =
    last?.role === "assistant" && (hasText(last) || (showThinking && hasReasoning(last)));
  const waiting = busy && !lastHasContent;

  if (messages.length === 0) return <EmptyState onSuggestion={onSuggestion} />;

  return (
    <div className="message-list">
      {messages.map((message) => {
        const showsReasoning = showThinking && hasReasoning(message);
        if (message.role === "assistant" && !hasText(message) && !showsReasoning) return null;

        if (message.role === "user") {
          return (
            <Bubble
              key={message.id}
              className="bubble-user"
              placement="end"
              variant="filled"
              shape="corner"
              content={<UserContent message={message} />}
            />
          );
        }

        const streaming = status === "streaming" && message.id === last?.id;
        const answer = textOf(message);
        const sources = sourcesOf(message);
        const phase = speaking?.id === message.id ? speaking.phase : undefined;

        return (
          <Bubble
            key={message.id}
            className="bubble-answer"
            placement="start"
            variant="borderless"
            content={
              <div className="answer">
                {message.parts.map((part, index) => {
                  if (part.type === "text") {
                    return (
                      <Markdown key={index} final={part.state !== "streaming"}>
                        {part.text}
                      </Markdown>
                    );
                  }
                  if (part.type === "reasoning" && showThinking && part.text !== "") {
                    // 只有这条消息还在生成时，"streaming"才算数：历史里中途保存的残留状态不该一直转圈。
                    const active = streaming && part.state === "streaming";
                    return <Thinking key={index} text={part.text} active={active} />;
                  }
                  return null;
                })}
                {sources.length > 0 && (
                  <Sources title={`参考了 ${sources.length} 个网页`} items={sources} />
                )}
                {/* 边生成边读时按钮要留着，用户才能中途停掉 */}
                {capabilities.tts && answer && (!streaming || phase) && (
                  <div className="answer-actions">
                    <Tooltip title={phase ? "停止朗读" : "朗读这段回答"}>
                      <Button
                        type="text"
                        size="small"
                        aria-label={phase ? "停止朗读" : "朗读"}
                        icon={
                          phase === "loading" ? (
                            <LoadingOutlined />
                          ) : phase ? (
                            <PauseCircleOutlined />
                          ) : (
                            <SoundOutlined />
                          )
                        }
                        onClick={() => (phase ? onStopSpeak() : onSpeak(message.id, answer))}
                      />
                    </Tooltip>
                    {phase === "loading" && <span className="answer-hint">合成中…</span>}
                  </div>
                )}
              </div>
            }
          />
        );
      })}
      {waiting && (
        <Bubble
          placement="start"
          variant="borderless"
          loading
          content={<span className="thinking">思考中…</span>}
        />
      )}
      <div ref={endRef} />
    </div>
  );
}
