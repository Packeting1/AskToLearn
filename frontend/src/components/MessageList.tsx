import {
  BulbOutlined,
  LinkOutlined,
  LoadingOutlined,
  MessageOutlined,
  PauseCircleOutlined,
  ReadOutlined,
  SoundOutlined,
} from "@ant-design/icons";
import { Bubble, Prompts, Sources, ThoughtChain, Welcome } from "@ant-design/x";
import { Button, Tooltip } from "antd";
import type { ChatStatus, UIMessage } from "ai";
import { useState } from "react";
import type { RefObject } from "react";

import type { Capabilities } from "../lib/api";
import type { ConversationSummary } from "../lib/history";
import { type AnswerBlock, type ToolCall, answerBlocks, imagesOf, textOf } from "../lib/messages";
import { type Anchor, splitAtAnchors } from "../lib/paragraphs";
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
  /** 当前会话上挂着的子引用会话（BTW）。 */
  childSessions: ConversationSummary[];
  onSpeak: (id: string, markdown: string) => void;
  onStopSpeak: () => void;
  onSuggestion: (text: string) => void;
  onOpenChild: (id: string) => void;
  /** 空会话时显示欢迎和三个建议问题；子会话里不显示。 */
  showSuggestions?: boolean;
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

const TOOL_TITLES: Record<string, string> = {
  web_search: "联网搜索",
  web_fetch: "打开网页",
};

/** 工具调用里最值得看的一句：搜索词或网址。 */
function toolSubject(tool: ToolCall): string | undefined {
  const { input } = tool;
  if (input === null || typeof input !== "object") return undefined;
  for (const key of ["query", "url", "q"]) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return undefined;
}

function brief(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const line = (text ?? "").replace(/\s+/g, " ").trim();
  return line.length > 600 ? `${line.slice(0, 600)}…` : line;
}

/** 展开思维链节点时看到的东西：发出去的参数，和拿回来的结果。 */
function toolDetail(tool: ToolCall): string {
  const lines: string[] = [];
  if (tool.input !== undefined) lines.push(`输入：${brief(tool.input)}`);
  if (tool.errorText) lines.push(`出错：${tool.errorText}`);
  else if (tool.output !== undefined) lines.push(`结果：${brief(tool.output)}`);
  return lines.join("\n");
}

function toolStatus(tool: ToolCall): "loading" | "success" | "error" {
  if (tool.state === "output-error") return "error";
  if (tool.state === "output-available") return "success";
  return "loading";
}

/** 站点的 favicon，加载不出来就退回一个通用链接图标。 */
function SiteIcon({ src }: { src?: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <LinkOutlined />;
  return (
    <img className="source-icon" src={src} alt="" loading="lazy" onError={() => setBroken(true)} />
  );
}

/** 被引用的那段正文末尾的小气泡，点开进入子会话。 */
function ChildChip({ child, onOpen }: { child: ConversationSummary; onOpen: (id: string) => void }) {
  const turns = child.turns ?? 0;
  return (
    <button type="button" className="btw-chip" onClick={() => onOpen(child.id)}>
      <MessageOutlined />
      <span>{turns > 0 ? `顺便一提 · ${turns}` : "顺便一提"}</span>
    </button>
  );
}

/**
 * 一段正文。有子会话挂在这段话上时，按段落切开，把气泡放在引用文字所在那一段的末尾。
 */
function AnswerText({
  text,
  final,
  anchors,
  sessions,
  onOpen,
}: {
  text: string;
  final: boolean;
  anchors: Anchor[];
  sessions: ConversationSummary[];
  onOpen: (id: string) => void;
}) {
  if (anchors.length === 0) return <Markdown final={final}>{text}</Markdown>;

  const sections = splitAtAnchors(text, anchors);
  return (
    <>
      {sections.map((section, index) => (
        <div key={index} className="answer-section">
          {section.text !== "" && <Markdown final={final}>{section.text}</Markdown>}
          {section.childIds.map((id) => {
            const child = sessions.find((item) => item.id === id);
            return child ? <ChildChip key={id} child={child} onOpen={onOpen} /> : null;
          })}
        </div>
      ))}
    </>
  );
}

function AnswerPart({
  block,
  streaming,
  anchors,
  sessions,
  onOpenChild,
}: {
  block: AnswerBlock;
  streaming: boolean;
  /** 这条消息上挂着的子会话。 */
  anchors: Anchor[];
  sessions: ConversationSummary[];
  onOpenChild: (id: string) => void;
}) {
  switch (block.kind) {
    case "text":
      return (
        <AnswerText
          text={block.text}
          final={!block.streaming}
          anchors={anchors}
          sessions={sessions}
          onOpen={onOpenChild}
        />
      );
    case "reasoning":
      return <Thinking text={block.text} active={streaming && block.streaming} />;
    case "sources":
      return (
        <Sources
          className="answer-sources"
          defaultExpanded={false}
          title={`参考了 ${block.items.length} 个网页`}
          items={block.items.map((item) => ({
            key: item.key,
            title: item.title,
            url: item.url,
            icon: <SiteIcon src={item.icon} />,
          }))}
        />
      );
    case "tools":
      return (
        <ThoughtChain
          className="answer-tools"
          items={block.items.map((tool) => {
            const detail = toolDetail(tool);
            const status = toolStatus(tool);
            return {
              key: tool.key,
              title: TOOL_TITLES[tool.name] ?? tool.name,
              description: toolSubject(tool),
              status,
              blink: status === "loading",
              collapsible: detail !== "",
              content: <pre className="tool-detail">{detail}</pre>,
            };
          })}
        />
      );
  }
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
  childSessions,
  onSpeak,
  onStopSpeak,
  onSuggestion,
  onOpenChild,
  showSuggestions = true,
  endRef,
}: MessageListProps) {
  const last = messages[messages.length - 1];
  const busy = status === "submitted" || status === "streaming";
  // 模型先"思考"再回答。思考内容开着显示时，它自己就是进度提示；
  // 没开、或者还什么都没到的时候，助手消息还没有可显示的内容，只显示"思考中…"。
  const lastBlocks = last?.role === "assistant" ? answerBlocks(last) : [];
  const lastHasContent = lastBlocks.some((block) => block.kind !== "reasoning" || showThinking);
  const waiting = busy && !lastHasContent;

  if (messages.length === 0) {
    if (!showSuggestions) {
      return <p className="btw-hint">在输入框里顺便问一句，这段对话不会影响主会话。</p>;
    }
    return <EmptyState onSuggestion={onSuggestion} />;
  }

  return (
    <div className="message-list">
      {messages.map((message) => {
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
        // 思考、工具、来源、正文按模型输出的顺序排开，别都堆到消息末尾。
        const blocks = answerBlocks(message).filter(
          (block) => block.kind !== "reasoning" || showThinking,
        );
        if (blocks.length === 0) return null;

        const answer = textOf(message);
        const phase = speaking?.id === message.id ? speaking.phase : undefined;
        // 这条消息上挂着的子会话；气泡插在引用文字所在那一段末尾。
        const mine = childSessions.filter((child) => child.anchor?.messageId === message.id);
        const anchors = mine.flatMap((child) =>
          child.anchor ? [{ id: child.id, quote: child.anchor.quote }] : [],
        );

        return (
          <Bubble
            key={message.id}
            className="bubble-answer"
            placement="start"
            variant="borderless"
            content={
              <div className="answer" data-message-id={message.id}>
                {blocks.map((block, index) => (
                  <AnswerPart
                    key={index}
                    block={block}
                    streaming={streaming}
                    anchors={anchors}
                    sessions={mine}
                    onOpenChild={onOpenChild}
                  />
                ))}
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
