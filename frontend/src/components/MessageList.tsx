import {
  EditOutlined,
  LinkOutlined,
  MessageOutlined,
  ReadOutlined,
} from "@ant-design/icons";
import { Bubble, Sources, ThoughtChain, Welcome } from "@ant-design/x";
import { Button, Image, Input } from "antd";
import type { ChatStatus, UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

import type { Capabilities } from "../lib/api";
import type { ActionOutput, Suggestion, UiAction } from "../lib/actions";
import { parseAction } from "../lib/actions";
import type { Starter } from "../lib/learning";
import type { TodayPlan } from "../lib/plan";
import type { DailyWrapText } from "../lib/wrap";
import { askNote, isEmptyBoard, parseMindmap, parseVisual } from "../lib/clientTools";
import type { ConversationSummary } from "../lib/history";
import { LocalStudyCard } from "./LocalStudyCard";
import { LOCAL_STUDY, type AnswerBlock, type ToolCall, answerBlocks, imagesOf, textOf } from "../lib/messages";
import { FOLLOW_UPS, followUpTarget } from "../lib/followUps";
import { outgoingMessage, splitQuote } from "../lib/quote";
import { waitingLabel } from "../lib/duration";
import { useElapsedSeconds } from "../hooks/useElapsedSeconds";
import type { SpeakerState } from "../hooks/useSpeaker";
import { AnswerActions } from "./AnswerActions";
import { Markdown } from "./Markdown";
import { MindMap } from "./MindMap";
import { ActionSuggestionCard } from "./ActionSuggestionCard";
import { BankCard } from "./BankCard";
import { DailyWrap } from "./DailyWrap";
import { QuizCard } from "./QuizCard";
import { Thinking } from "./Thinking";
import { TodayBrief, type TeacherBrief } from "./TodayBrief";
import { TodayPlanCard } from "./TodayPlanCard";
import { VisualFrame } from "./VisualFrame";

interface MessageListProps {
  sessionId?: string;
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
  /** 学生接受了 AI 的建议、或点了欢迎页的入口：由外面打开对应的地方；返回是否真的过去了。 */
  onAction?: (action: UiAction | Suggestion) => boolean;
  /** 打开会话时就已经在的工具调用：这些题的作答耗时不可信。 */
  restoredToolIds?: ReadonlySet<string>;
  /** 空会话时显示欢迎语；子会话里换成一句提示。 */
  showWelcome?: boolean;
  /** 搜索或打开笔记来源时滚到这条消息并短暂高亮；找不到就不动。 */
  scrollToMessageId?: string;
  /** 空会话时欢迎语下面的起手按钮。 */
  starters?: Starter[];
  /** 欢迎页顶上的「今天计划」卡；没有计划就不给。 */
  todayPlan?: TodayPlan | null;
  /** 欢迎页最上面的一行老师状态：到期、倒计时、上次来过。 */
  brief?: TeacherBrief;
  /** 晚上或计划做完时的三行收尾卡。 */
  dailyWrap?: { text: DailyWrapText; onDismiss: () => void };
  onStart?: (text: string) => void;
  /** 重新生成最后一条回答；不传就没有这个按钮。 */
  onRegenerate?: () => void;
  /** 收藏整条回答；不传就没有这个按钮。返回 false 表示没收藏成。 */
  onBookmarkAnswer?: (messageId: string, text: string) => Promise<boolean | void> | void;
  /** 编辑最后一条提问并重发；不传就没有「编辑」。 */
  onEditQuestion?: (messageId: string, text: string) => void;
  /** 传了才在最后一条回答下面显示一键追问；子会话和快捷提问不传。 */
  onFollowUp?: (text: string) => void;
  /** 回答操作栏里额外放的按钮。 */
  answerExtra?: (message: UIMessage) => ReactNode;
  endRef: RefObject<HTMLDivElement | null>;
}

const NO_TOOLS: ReadonlySet<string> = new Set();

function UserContent({ message }: { message: UIMessage }) {
  const { quote, question } = splitQuote(textOf(message));
  const images = imagesOf(message);
  return (
    <div className="question" data-message-id={message.id}>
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

/** 编辑最后一条提问：引用和图片原样保留，只改文字。 */
function QuestionEditor({
  message,
  onConfirm,
  onCancel,
}: {
  message: UIMessage;
  onConfirm: (text: string) => void;
  onCancel: () => void;
}) {
  const { quote, question } = splitQuote(textOf(message));
  const [draft, setDraft] = useState(question);
  const images = imagesOf(message);
  const kept = quote !== undefined || images.length > 0;
  const outgoing = outgoingMessage(quote, draft);
  const canSend = outgoing !== undefined || images.length > 0;
  return (
    <div className="question-editor">
      {/* 引用和图片跟着这条提问走、改不了，但仍然显示出来，免得以为它们被丢了。 */}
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
      <Input.TextArea
        autoFocus
        autoSize={{ minRows: 2, maxRows: 8 }}
        aria-label="编辑提问"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          // 别让外壳的 Esc 把整个面板一起关掉。
          event.nativeEvent.stopPropagation();
          onCancel();
        }}
      />
      {kept && <p className="question-editor-note">引用和图片保持不变</p>}
      <div className="question-editor-actions">
        <Button onClick={onCancel}>取消</Button>
        <Button type="primary" disabled={!canSend} onClick={() => onConfirm(outgoing ?? "")}>
          重新发送
        </Button>
      </div>
    </div>
  );
}

function UserBubble({
  message,
  onEdit,
}: {
  message: UIMessage;
  /** 只有最后一条提问、且没在生成时才传。 */
  onEdit?: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing && onEdit) {
    return (
      <QuestionEditor
        message={message}
        onCancel={() => setEditing(false)}
        onConfirm={(text) => {
          setEditing(false);
          onEdit(text);
        }}
      />
    );
  }
  return (
    <Bubble
      className="bubble-user"
      placement="end"
      variant="filled"
      shape="corner"
      content={<UserContent message={message} />}
      footerPlacement="outer-end"
      footer={
        onEdit && (
          <Button
            className="question-edit-btn"
            type="text"
            size="small"
            icon={<EditOutlined />}
            aria-label="编辑提问"
            onClick={() => setEditing(true)}
          />
        )
      }
    />
  );
}

/** 等第一个字的时候：思考中 + 已等了多久，让人知道没卡住。 */
function WaitingHint() {
  const seconds = useElapsedSeconds(true);
  return (
    <span className="thinking" role="status">
      {waitingLabel(seconds)}
    </span>
  );
}

function FollowUps({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="follow-ups" role="group" aria-label="继续追问">
      {FOLLOW_UPS.map((item) => (
        <button key={item.label} type="button" className="follow-up" onClick={() => onPick(item.text)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

const TOOL_TITLES: Record<string, string> = {
  answer_history: "核对作答记录",
  search_notebook: "检索收藏",
  pick_weak_questions: "挑选练习题",
  analyze_mistakes: "分析错答模式",
  get_concept_mastery: "查看掌握情况",
  check_prerequisites: "检查前置知识",
  compare_performance: "对比学习表现",
  get_drill_history: "回顾短练",
  get_study_context: "了解当前学习进度",
  evaluate_explanation: "评估复述",
  check_solution_steps: "核对解题步骤",
  generate_contrast: "辨析易混概念",
  get_review_queue: "安排到期复习",
  get_exam_history: "查看已交试卷",
  analyze_exam_loss: "分析试卷失分",
  optimize_study_plan: "预览计划调整",
  get_teaching_history: "回顾讲解反馈",
  get_unresolved_questions: "整理待解决疑问",
  manage_learning_memory: "更新学习记忆",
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
    <div className="btw-chips" role="group" aria-label="相关的子会话">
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
  sessionId?: string;
  block: AnswerBlock;
  streaming: boolean;
  restoredToolIds: ReadonlySet<string>;
  onToolOutput?: (tool: ToolCall, output: unknown) => void;
  onAction?: (action: UiAction | Suggestion) => boolean;
  /** 做题卡上的「为什么错 / 变式 / 我讲讲」交给同一个发送通道。 */
  onStart?: (text: string) => void;
}

function AnswerPart({
  sessionId,
  block,
  streaming,
  restoredToolIds,
  onToolOutput,
  onAction,
  onStart,
}: AnswerPartProps) {
  switch (block.kind) {
    case "text":
      // 回答被打断（停止、出错）时片段仍标着 streaming，别让它一直停在「还在输入」。
      return <Markdown final={!(block.streaming && streaming)}>{block.text}</Markdown>;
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
            onAsk={onStart}
          />
        );
      }
      if (block.tool.name === "ask_bank_question") {
        return (
          <BankCard
            tool={block.tool}
            timed={!restoredToolIds.has(block.tool.key)}
            onAnswer={(output) => onToolOutput?.(block.tool, output)}
            onAsk={onStart}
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
      if (LOCAL_STUDY.has(block.tool.name)) {
        return <LocalStudyCard key={block.tool.key} tool={block.tool} sessionId={sessionId} onOutput={onToolOutput} />;
      }
      if (block.tool.name === "propose_action" || block.tool.name === "start_targeted_drill") {
        const args = block.tool.input as { topic?: string; objective?: string } | undefined;
        const drill = block.tool.name === "start_targeted_drill";
        const input = drill ? {
          action: "start_review", title: `短练 · ${args?.topic ?? ""}`,
          detail: args?.objective, concepts: [args?.topic],
        } : block.tool.input;
        const suggestion = parseAction(input);
        return (
          <ActionSuggestionCard
            key={block.tool.key}
            tool={{ ...block.tool, input }}
            onDecide={(output: ActionOutput) => {
              onToolOutput?.(block.tool, output);
              // 拒绝只回填，不用让模型接着说；接受才请外面打开那个地方。
              if (!output.accepted || !suggestion) return true;
              return onAction?.(drill ? { ...suggestion, objective: suggestion.detail } : suggestion) ?? false;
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

interface EmptyStateProps {
  starters: Starter[];
  todayPlan: TodayPlan | null;
  brief?: TeacherBrief;
  dailyWrap?: { text: DailyWrapText; onDismiss: () => void };
  onStart: (text: string) => void;
  onAction?: (action: UiAction) => boolean;
}

function EmptyState({ starters, todayPlan, brief, dailyWrap, onStart, onAction }: EmptyStateProps) {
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
      {brief && (
        <TodayBrief
          brief={brief}
          onReview={() => onAction?.("start_review")}
          onPlan={() => onAction?.("open_plan")}
        />
      )}
      {todayPlan && <TodayPlanCard plan={todayPlan} onOpen={() => onAction?.("open_plan")} />}
      {dailyWrap && <DailyWrap wrap={dailyWrap.text} onDismiss={dailyWrap.onDismiss} />}
      {starters.length > 0 && (
        <div className="starters" role="group" aria-label="起手问题">
          {starters.map((starter) => (
            <Button
              key={starter.label}
              shape="round"
              onClick={() => ("open" in starter ? onAction?.(starter.open) : onStart(starter.text))}
            >
              {starter.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export function MessageList({
  sessionId,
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
  todayPlan = null,
  brief,
  dailyWrap,
  onStart = () => {},
  onRegenerate,
  onBookmarkAnswer,
  onEditQuestion,
  onFollowUp,
  answerExtra,
  endRef,
}: MessageListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!scrollToMessageId) return;
    const target = [...(listRef.current?.querySelectorAll<HTMLElement>(".answer[data-message-id], .question[data-message-id]") ?? [])].find(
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
  const followTarget = onFollowUp ? followUpTarget(messages, busy) : undefined;
  const lastUser = [...messages].reverse().find((message) => message.role === "user");

  if (messages.length === 0) {
    if (!showWelcome) {
      return <p className="btw-hint">在输入框里顺便问一句，这段对话不会影响主会话。</p>;
    }
    return (
      <EmptyState
        starters={starters}
        todayPlan={todayPlan}
        brief={brief}
        dailyWrap={dailyWrap}
        onStart={onStart}
        onAction={onAction}
      />
    );
  }

  return (
    <div className="message-list" ref={listRef}>
      {messages.map((message) => {
        if (message.role === "user") {
          const canEdit = onEditQuestion && !busy && message.id === lastUser?.id;
          return (
            <UserBubble
              key={message.id}
              message={message}
              onEdit={canEdit ? (text) => onEditQuestion(message.id, text) : undefined}
            />
          );
        }

        const streaming = status === "streaming" && message.id === last?.id;
        // 思考、工具、来源、正文按模型输出的顺序排开，别都堆到消息末尾。
        const blocks = answerBlocks(message).filter((block) => isShown(block, showThinking));
        if (blocks.length === 0) return null;

        const answer = textOf(message);
        const phase = speaking?.id === message.id ? speaking.phase : undefined;
        const isLast = message.id === last?.id;
        // 生成中的最后一条只留朗读（边生成边读时用来停），复制 / 收藏 / 重试等结束后再出现。
        const generating = busy && isLast;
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
                    sessionId={sessionId}
                    key={index}
                    block={block}
                    streaming={streaming}
                    restoredToolIds={restoredToolIds}
                    onToolOutput={onToolOutput}
                    onAction={onAction}
                    onStart={onStart}
                  />
                ))}
                {mine.length > 0 && <ChildChips sessions={mine} onOpen={onOpenChild} />}
                {/* 生成中不显示；边生成边读时只剩朗读按钮，用户才能中途停掉。
                    「加入复习」只给最后一条，历史回答上不摆一排挤在一起。 */}
                {answer && (!(busy && isLast) || phase) && (
                  <AnswerActions
                    text={answer}
                    showCopy={!generating}
                    speech={
                      capabilities.tts
                        ? {
                            phase,
                            onSpeak: () => onSpeak(message.id, answer),
                            onStop: onStopSpeak,
                          }
                        : undefined
                    }
                    onRegenerate={onRegenerate && isLast && !generating ? onRegenerate : undefined}
                    onBookmark={
                      !generating && onBookmarkAnswer
                        ? () => onBookmarkAnswer(message.id, answer)
                        : undefined
                    }
                    extra={!generating && answerExtra && isLast ? answerExtra(message) : undefined}
                  />
                )}
                {followTarget === message.id && onFollowUp && <FollowUps onPick={onFollowUp} />}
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
          content={<WaitingHint />}
        />
      )}
      <div ref={endRef} />
    </div>
  );
}
