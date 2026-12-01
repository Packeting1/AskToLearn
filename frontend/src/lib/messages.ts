import { getToolName, isToolUIPart } from "ai";
import type { FileUIPart, UIMessage } from "ai";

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
  | { kind: "tools"; items: ToolCall[] };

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
    if (tool) pushTool(blocks, tool);
  }
  return blocks;
}

/** 存进 IndexedDB 的版本：思考过程不当历史保存，重开应用也不用再显示一遍。 */
export function withoutReasoning(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) =>
    message.parts.some((part) => part.type === "reasoning")
      ? { ...message, parts: message.parts.filter((part) => part.type !== "reasoning") }
      : message,
  );
}

export function imagesOf(message: UIMessage): FileUIPart[] {
  return message.parts.filter(
    (part): part is FileUIPart => part.type === "file" && part.mediaType.startsWith("image/"),
  );
}
