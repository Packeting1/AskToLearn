import { getToolName, isToolUIPart } from "ai";
import type { FileUIPart, UIMessage } from "ai";

import { isBinaryOutput } from "./clientTools";

/** 一条消息里的单个片段（文字、思考、工具、来源、图片……）。 */
type Part = UIMessage["parts"][number];

/** 消息里所有文字部分，段落之间空一行。 */
export function textOf(message: UIMessage): string {
  return message.parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .filter((text) => text !== "")
    .join("\n\n");
}

export interface SourceLink {
  key: string;
  title: string;
  url: string;
  /** 站点自己的图标；网址解析不出站点时没有。 */
  icon?: string;
}

export interface ToolCall {
  /** 工具调用的 id，同一条消息里唯一。 */
  key: string;
  name: string;
  /** `input-streaming` / `input-available` / `output-available` / `output-error`。 */
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

/**
 * 回答按模型输出的顺序拆成几块：思考、工具调用、来源、正文。
 * 模型先搜资料再接着想、最后写答案，所以这几个块不能都堆到消息末尾。
 */
export type AnswerBlock =
  | { kind: "text"; text: string; streaming: boolean }
  | { kind: "reasoning"; text: string; streaming: boolean }
  | { kind: "sources"; items: SourceLink[] }
  | { kind: "tools"; items: ToolCall[] }
  /** 出题、询问、思维导图：不进思维链，各自单独成块。 */
  | { kind: "card"; tool: ToolCall };

/** 单独成块的工具。 */
export const LOCAL_STUDY = new Set(["search_learning_history", "search_materials", "get_session_summary"]);
const CARD_TOOLS = new Set([
  ...LOCAL_STUDY,
  "start_targeted_drill",
  "ask_question",
  "ask_student",
  "ask_bank_question",
  "show_mindmap",
  "propose_action",
]);
/** 前端执行、把结果交回后端的工具：结果到齐后要让模型接着往下说。 */
const CLIENT_TOOLS = new Set([...LOCAL_STUDY, "ask_question", "ask_student", "ask_bank_question", "view_board"]);
/** 要学生作答的工具。 */
const ASKING_TOOLS = new Set([...LOCAL_STUDY, "ask_question", "ask_student", "ask_bank_question"]);
/** AI 的建议卡：学生点「好」或「不用」只是记下来，不用让模型接着说。 */
const SUGGEST_TOOLS = new Set(["propose_action", "start_targeted_drill"]);

/** 站点图标：网站根目录下的 favicon.ico，加载失败时由界面自己换成通用图标。 */
export function faviconOf(url: string): string | undefined {
  try {
    const { origin } = new URL(url);
    return origin === "null" ? undefined : `${origin}/favicon.ico`;
  } catch {
    return undefined;
  }
}

function sourceOf(part: Part): SourceLink | undefined {
  if (part.type !== "source-url") return undefined;
  return {
    key: part.url,
    title: part.title || part.url,
    url: part.url,
    icon: faviconOf(part.url),
  };
}

function toolOf(part: Part): ToolCall | undefined {
  if (!isToolUIPart(part)) return undefined;
  return {
    key: part.toolCallId,
    name: getToolName(part),
    state: part.state,
    input: "input" in part ? part.input : undefined,
    output: "output" in part ? part.output : undefined,
    errorText: "errorText" in part ? part.errorText : undefined,
  };
}

/** 同一个网址只留一条；挨着的来源合成一块，中间换了别的块就另起一块。 */
function pushSource(blocks: AnswerBlock[], source: SourceLink): void {
  const last = blocks[blocks.length - 1];
  if (last?.kind !== "sources") {
    blocks.push({ kind: "sources", items: [source] });
    return;
  }
  if (!last.items.some((item) => item.url === source.url)) last.items.push(source);
}

/** 连着调的几个工具合成一条思维链，中间换了别的块就另起一条。 */
function pushTool(blocks: AnswerBlock[], tool: ToolCall): void {
  const last = blocks[blocks.length - 1];
  if (last?.kind === "tools") last.items.push(tool);
  else blocks.push({ kind: "tools", items: [tool] });
}

export function answerBlocks(message: UIMessage): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  for (const part of message.parts) {
    if (part.type === "text") {
      if (part.text !== "") {
        blocks.push({ kind: "text", text: part.text, streaming: part.state === "streaming" });
      }
      continue;
    }
    if (part.type === "reasoning") {
      if (part.text !== "") {
        blocks.push({
          kind: "reasoning",
          text: part.text,
          streaming: part.state === "streaming",
        });
      }
      continue;
    }

    const source = sourceOf(part);
    if (source) {
      pushSource(blocks, source);
      continue;
    }

    const tool = toolOf(part);
    if (!tool) continue;
    if (CARD_TOOLS.has(tool.name)) blocks.push({ kind: "card", tool });
    else pushTool(blocks, tool);
  }
  return blocks;
}

const BOARD_PLACEHOLDER = "（画板图片已省略）";

function withoutBoardImage(part: Part): Part {
  if (!isToolUIPart(part) || getToolName(part) !== "view_board") return part;
  if (part.state !== "output-available" || !isBinaryOutput(part.output)) return part;
  return { ...part, output: BOARD_PLACEHOLDER };
}

/**
 * 存进 IndexedDB 的版本：思考过程不当历史保存，重开应用也不用再显示一遍；
 * 看画板拿到的图只在那一轮有用，换成文字占位，免得历史越存越大。
 */
export function forStorage(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    const parts = message.parts
      .filter((part) => part.type !== "reasoning")
      .map(withoutBoardImage);
    const unchanged =
      parts.length === message.parts.length && parts.every((part, i) => part === message.parts[i]);
    return unchanged ? message : { ...message, parts };
  });
}

function stateIn(part: Part, names: Set<string>): string | undefined {
  return isToolUIPart(part) && names.has(getToolName(part)) ? part.state : undefined;
}

/**
 * 客户端工具刚交回结果时，要不要让模型接着说：最后一条是助手消息、它的最后一个片段是客户端工具且已有结果，
 * 并且同一条里没有还在等学生的。服务端工具刚跑完、show_mindmap 都不触发。返回触发的那次调用 id。
 */
export function resumeTrigger(messages: UIMessage[]): string | undefined {
  const last = messages[messages.length - 1];
  if (last?.role !== "assistant") return undefined;
  const tail = last.parts[last.parts.length - 1];
  if (!tail || !isToolUIPart(tail) || !CLIENT_TOOLS.has(getToolName(tail))) return undefined;
  if (tail.state !== "output-available") return undefined;
  const waiting = last.parts.some((part) => {
    const state = stateIn(part, CLIENT_TOOLS);
    return state === "input-streaming" || state === "input-available";
  });
  return waiting ? undefined : tail.toolCallId;
}

/**
 * 学生没答就发了新消息：把还在等答案的题和询问标成跳过，没理会的建议卡标成忽略。
 * 直接改消息而不走 addToolOutput，这样不会触发自动续跑，只发学生这一条。
 */
export function skipPending(messages: UIMessage[]): UIMessage[] {
  const awaiting = (part: Part) => {
    if (!isToolUIPart(part) || part.state !== "input-available") return false;
    const name = getToolName(part);
    return ASKING_TOOLS.has(name) || SUGGEST_TOOLS.has(name);
  };
  const closing = (part: Part): unknown =>
    isToolUIPart(part) && SUGGEST_TOOLS.has(getToolName(part)) ? { accepted: false } : { skipped: true };
  if (!messages.some((message) => message.parts.some(awaiting))) return messages;
  return messages.map((message) =>
    message.parts.some(awaiting)
      ? {
          ...message,
          parts: message.parts.map((part) =>
            awaiting(part) ? ({ ...part, state: "output-available", output: closing(part) } as Part) : part,
          ),
        }
      : message,
  );
}

/** 这条消息里有没有题或询问在等学生作答。 */
export function awaitsAnswer(message: UIMessage): boolean {
  return message.parts.some(
    (part) => isToolUIPart(part) && part.state === "input-available" && ASKING_TOOLS.has(getToolName(part)),
  );
}

/** 最后一条助手消息里还在等学生回答的询问。 */
export function pendingAskStudent(messages: UIMessage[]): ToolCall | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index].role !== "assistant") continue;
    for (const part of messages[index].parts) {
      const tool = toolOf(part);
      if (tool?.name === "ask_student" && tool.state === "input-available") return tool;
    }
    return undefined;
  }
  return undefined;
}

/** 消息里所有工具调用的 id。 */
export function toolCallIds(messages: UIMessage[]): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    for (const part of message.parts) if (isToolUIPart(part)) ids.add(part.toolCallId);
  }
  return ids;
}

/** 网址里不会出现的字符就停：中文标点、引号、反斜杠。 */
const URL_IN_TEXT = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g;

/** 工具结果里的地址常被包在 Markdown 或句子标点里（`![图](https://a.com/b.png)`），收尾这些不算地址。 */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}"']+$/;

/**
 * 一条消息里工具结果（联网搜索、抓网页……）出现过的 http(s) 地址。
 * 生成式界面的 Image 只画这些：模型编的地址、学生的话都不会进这个集合。
 */
export function imageSourcesOf(message: UIMessage): ReadonlySet<string> {
  const urls = new Set<string>();
  for (const part of message.parts) {
    if (!isToolUIPart(part) || part.state !== "output-available" || !("output" in part)) continue;
    const text = JSON.stringify(part.output) ?? "";
    for (const match of text.matchAll(URL_IN_TEXT)) {
      urls.add(match[0]);
      urls.add(match[0].replace(TRAILING_PUNCTUATION, ""));
    }
  }
  return urls;
}

export function imagesOf(message: UIMessage): FileUIPart[] {
  return message.parts.filter(
    (part): part is FileUIPart => part.type === "file" && part.mediaType.startsWith("image/"),
  );
}
