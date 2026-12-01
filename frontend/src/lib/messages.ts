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

export function imagesOf(message: UIMessage): FileUIPart[] {
  return message.parts.filter(
    (part): part is FileUIPart => part.type === "file" && part.mediaType.startsWith("image/"),
  );
}
