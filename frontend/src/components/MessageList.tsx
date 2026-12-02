import {
  LinkOutlined,
  LoadingOutlined,
  MessageOutlined,
  PauseCircleOutlined,
  ReadOutlined,
  SoundOutlined,
} from "@ant-design/icons";
import { Bubble, Sources, ThoughtChain, Welcome } from "@ant-design/x";
import { Button, Image, Tooltip } from "antd";
import type { ChatStatus, UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import type { Capabilities } from "../lib/api";
import type { ActionName, ActionOutput } from "../lib/actions";
import { parseAction } from "../lib/actions";
import type { Starter } from "../lib/learning";
import { askNote, isEmptyBoard, parseMindmap, parseVisual } from "../lib/clientTools";
import type { ConversationSummary } from "../lib/history";
import { type AnswerBlock, type ToolCall, answerBlocks, imagesOf, textOf } from "../lib/messages";
import { splitQuote } from "../lib/quote";
import type { SpeakerState } from "../hooks/useSpeaker";
import { Markdown } from "./Markdown";
import { MindMap } from "./MindMap";
import { ActionSuggestionCard } from "./ActionSuggestionCard";
import { BankCard } from "./BankCard";
import { QuizCard } from "./QuizCard";
import { Thinking } from "./Thinking";
import { VisualFrame } from "./VisualFrame";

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
  onOpenChild: (id: string) => void;
  /** 学生在卡片上作答，把结果交给对应的工具调用。 */
  onToolOutput?: (tool: ToolCall, output: unknown) => void;
  /** 学生接受了 AI 的建议：由外面打开对应的地方；返回是否真的过去了。 */
  onAction?: (action: ActionName) => boolean;
  /** 打开会话时就已经在的工具调用：这些题的作答耗时不可信。 */
  restoredToolIds?: ReadonlySet<string>;
  /** 空会话时显示欢迎语；子会话里换成一句提示。 */
  showWelcome?: boolean;
  /** 挂载后滚到这条回答并短暂高亮；找不到就不动。 */
  scrollToMessageId?: string;
  /** 空会话时欢迎语下面的起手按钮。 */
  starters?: Starter[];
  onStart?: (text: string) => void;
  endRef: RefObject<HTMLDivElement | null>;
}

const NO_TOOLS: ReadonlySet<string> = new Set();

function UserContent({ message }: { message: UIMessage }) {
  const { quote, question } = splitQuote(textOf(message));
  const images = imagesOf(message);
  return (
    <div className="question">
      {images.length > 0 && (
        <Image.PreviewGroup>
          <div className="question-images">
            {images.map((image, index) => (
              <Image key={index} src={image.url} alt={image.filename ?? "图片"} />
            ))}
          </div>
        </Image.PreviewGroup>
      )}
      {quote && <blockquote className="question-quote">{quote}</blockquote>}
      {question && <div className="question-text">{question}</div>}
    </div>
  );
}

const TOOL_TITLES: Record<string, string> = {
  web_search: "联网搜索",
  web_fetch: "打开网页",
  view_board: "查看画板",
  remember: "记下了",
  forget: "忘掉了",
  set_profile: "更新了了解到的你",
};

/** 工具调用里最值得看的一句：搜索词、网址，或者 AI 记下的那句话。 */
function toolSubject(tool: ToolCall): string | undefined {
  const { input } = tool;
  if (input === null || typeof input !== "object") return undefined;
  for (const key of ["query", "url", "q", "text", "value"]) {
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
  // 画板的结果是整张图的 base64，不能打出来。
  if (tool.name === "view_board") {
    if (tool.state !== "output-available") return "";
    return isEmptyBoard(tool.output) ? "画板是空的" : "已查看";
  }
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

/** 气泡上引用的开头几个字：同一条回答上有多个子会话时靠它分辨。 */
const CHIP_QUOTE_CHARS = 12;

function chipLabel(child: ConversationSummary): string {
  const quote =
    child.anchor?.kind === "message" ? child.anchor.quote.replace(/\s+/g, " ").trim() : "";
  const chars = Array.from(quote);
  const excerpt =
    chars.length > CHIP_QUOTE_CHARS ? `${chars.slice(0, CHIP_QUOTE_CHARS).join("")}…` : quote;
  return `${excerpt ? `「${excerpt}」` : "顺便一提"} · ${child.turns ?? 0} 轮`;
}

/** 回答末尾的小气泡，一个子会话一个，点开进入子会话（BTW）。 */
function ChildChips({
  sessions,
  onOpen,
}: {
  sessions: ConversationSummary[];
  onOpen: (id: string) => void;
}) {
  return (
    <div className="btw-chips">
      {sessions.map((child) => (
        <button key={child.id} type="button" className="btw-chip" onClick={() => onOpen(child.id)}>
          <MessageOutlined />
          <span>{chipLabel(child)}</span>
        </button>
      ))}
    </div>
  );
}

function ToolChain({ items }: { items: ToolCall[] }) {
  return (
    <ThoughtChain
      className="answer-tools"
      items={items.map((tool) => {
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

interface AnswerPartProps {
  block: AnswerBlock;
  streaming: boolean;
  restoredToolIds: ReadonlySet<string>;
  onToolOutput?: (tool: ToolCall, output: unknown) => void;
  onAction?: (action: ActionName) => boolean;
}

function AnswerPart({ block, streaming, restoredToolIds, onToolOutput, onAction }: AnswerPartProps) {
  switch (block.kind) {
    case "text":
      return <Markdown final={!block.streaming}>{block.text}</Markdown>;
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
      return <ToolChain items={block.items} />;
    case "card":
      if (block.tool.name === "ask_question") {
        return (
          <QuizCard
            tool={block.tool}
            timed={!restoredToolIds.has(block.tool.key)}
            onAnswer={(output) => onToolOutput?.(block.tool, output)}
          />
        );
      }
      if (block.tool.name === "ask_bank_question") {
        return (
          <BankCard
            tool={block.tool}
            timed={!restoredToolIds.has(block.tool.key)}
            onAnswer={(output) => onToolOutput?.(block.tool, output)}
          />
        );
      }
      if (block.tool.name === "ask_student") {
        const note = askNote(block.tool.input, block.tool.output);
        return note ? <p className="ask-note">{note}</p> : null;
      }
      if (block.tool.name === "show_visual") {
        if (block.tool.state === "input-streaming") return <p className="visual-pending">正在画图…</p>;
        const visual = parseVisual(block.tool.input);
        return <VisualFrame title={visual?.title ?? "图示"} html={visual?.html ?? ""} height={visual?.height ?? 320} />;
      }
      if (block.tool.name === "show_mindmap") {
        if (block.tool.state === "input-streaming") return <p className="visual-pending">正在整理导图…</p>;
        const mindmap = parseMindmap(block.tool.input);
        return <MindMap title={mindmap?.title ?? "思维导图"} root={mindmap?.root} />;
      }
      if (block.tool.name === "propose_action") {
        const suggestion = parseAction(block.tool.input);
        return (
          <ActionSuggestionCard
            tool={block.tool}
            onDecide={(output: ActionOutput) => {
              onToolOutput?.(block.tool, output);
              // 拒绝只回填，不用让模型接着说；接受才请外面打开那个地方。
              if (!output.accepted || !suggestion) return true;
              return onAction?.(suggestion.action) ?? false;
            }}
          />
        );
      }
      return <ToolChain items={[block.tool]} />;
  }
}

/** 询问还没答完时消息里什么都不显示（卡片停靠在输入框上方），整块不渲染。 */
function isShown(block: AnswerBlock, showThinking: boolean): boolean {
  if (block.kind === "reasoning") return showThinking;
  if (block.kind === "card" && block.tool.name === "ask_student") {
    return askNote(block.tool.input, block.tool.output) !== undefined;
  }
  return true;
}

function EmptyState({ starters, onStart }: { starters: Starter[]; onStart: (text: string) => void }) {
  return (
    <div className="welcome">
      {/* borderless：默认的 filled 会给欢迎语套一张浅灰卡片，像落地页上的横幅；
          iOS 的空状态是直接压在背景上的，图标、标题、说明三段就够。 */}
      <Welcome
        variant="borderless"
        icon={<ReadOutlined className="welcome-icon" />}
        title="遇到不会的题目，直接问我"
        description="文字、语音、拍照都可以；回答会边生成边显示，需要时可以朗读。"
      />
      {starters.length > 0 && (
        <div className="starters">
          {starters.map((starter) => (
            <Button key={starter.label} shape="round" onClick={() => onStart(starter.text)}>
              {starter.label}
            </Button>
          ))}
        </div>
      )}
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
  onOpenChild,
  onToolOutput,
  onAction,
  restoredToolIds = NO_TOOLS,
  showWelcome = true,
  scrollToMessageId,
  starters = [],
  onStart = () => {},
  endRef,
}: MessageListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!scrollToMessageId) return;
    const target = [...(listRef.current?.querySelectorAll<HTMLElement>(".answer[data-message-id]") ?? [])].find(
      (element) => element.dataset.messageId === scrollToMessageId,
    );
    if (!target) return;
    target.scrollIntoView({ block: "center" });
    target.classList.add("answer-flash");
    const timer = window.setTimeout(() => target.classList.remove("answer-flash"), 1600);
    return () => {
      window.clearTimeout(timer);
      target.classList.remove("answer-flash");
    };
  }, [scrollToMessageId]);

  const last = messages[messages.length - 1];
  const busy = status === "submitted" || status === "streaming";
  // 模型先"思考"再回答。思考内容开着显示时，它自己就是进度提示；
  // 没开、或者还什么都没到的时候，助手消息还没有可显示的内容，只显示"思考中…"。
  const lastBlocks = last?.role === "assistant" ? answerBlocks(last) : [];
  const lastHasContent = lastBlocks.some((block) => isShown(block, showThinking));
  const waiting = busy && !lastHasContent;

  if (messages.length === 0) {
    if (!showWelcome) {
      return <p className="btw-hint">在输入框里顺便问一句，这段对话不会影响主会话。</p>;
    }
    return <EmptyState starters={starters} onStart={onStart} />;
  }

  return (
    <div className="message-list" ref={listRef}>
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
        const blocks = answerBlocks(message).filter((block) => isShown(block, showThinking));
        if (blocks.length === 0) return null;

        const answer = textOf(message);
        const phase = speaking?.id === message.id ? speaking.phase : undefined;
        const mine = childSessions.filter(
          (child) => child.anchor?.kind === "message" && child.anchor.messageId === message.id,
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
                    restoredToolIds={restoredToolIds}
                    onToolOutput={onToolOutput}
                    onAction={onAction}
                  />
                ))}
                {mine.length > 0 && <ChildChips sessions={mine} onOpen={onOpenChild} />}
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
