import type { FileUIPart, UIMessage } from "ai";

/** 消息里所有文字部分，段落之间空一行。 */
export function textOf(message: UIMessage): string {
  return message.parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .filter((text) => text !== "")
    .join("\n\n");
}

export function hasText(message: UIMessage): boolean {
  return message.parts.some((part) => part.type === "text" && part.text !== "");
}

export function hasReasoning(message: UIMessage): boolean {
  return message.parts.some((part) => part.type === "reasoning" && part.text !== "");
}

interface Source {
  key: string;
  title: string;
  url: string;
}

/** 联网查资料时模型用到的网页（source-url 部分），同一个网址只留一条。 */
export function sourcesOf(message: UIMessage): Source[] {
  const sources = new Map<string, Source>();
  for (const part of message.parts) {
    if (part.type !== "source-url" || sources.has(part.url)) continue;
    sources.set(part.url, { key: part.url, title: part.title || part.url, url: part.url });
  }
  return [...sources.values()];
}

export function imagesOf(message: UIMessage): FileUIPart[] {
  return message.parts.filter(
    (part): part is FileUIPart => part.type === "file" && part.mediaType.startsWith("image/"),
  );
}
