export const MAX_QUOTE_CHARS = 1500;
export const DEFAULT_QUOTE_QUESTION = "请详细解释这段内容。";

/** 选中的文字太长时截断，避免一次引用占掉大半个上下文。 */
export function limitQuote(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_QUOTE_CHARS ? `${trimmed.slice(0, MAX_QUOTE_CHARS)}…` : trimmed;
}

/**
 * 把引用和问题拼成一条消息：引用写成 Markdown 引用块，后面空一行再写问题。
 * 只引用、没写问题时，补一句默认的提问。
 */
export function composeQuestion(quote: string | undefined, question: string): string {
  const body = question.trim();
  if (!quote) return body;
  const quoted = quote
    .split(/\r?\n/)
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
  return `${quoted}\n\n${body || DEFAULT_QUOTE_QUESTION}`;
}

/**
 * 点击发送时真正发出去的文本：引用和问题拼在一起，只有图片时返回空字符串。
 * 只选了引用没写字时补默认问题，所以不会出现"发了引用但模型看不到"的情况。
 */
export function outgoingMessage(quote: string | undefined, text: string): string | undefined {
  if (!text.trim() && !quote) return undefined;
  return composeQuestion(quote, text);
}

/** composeQuestion 的逆操作，用来在消息气泡里把引用单独显示出来。 */
export function splitQuote(text: string): { quote?: string; question: string } {
  const lines = text.split(/\r?\n/);
  let end = 0;
  while (end < lines.length && lines[end].startsWith(">")) end += 1;
  if (end === 0 || (end < lines.length && lines[end].trim() !== "")) return { question: text };

  const quote = lines
    .slice(0, end)
    .map((line) => line.replace(/^>\s?/, ""))
    .join("\n")
    .trim();
  return { quote: quote || undefined, question: lines.slice(end).join("\n").trim() };
}
