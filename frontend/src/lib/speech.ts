/**
 * 把回答的 Markdown 整理成适合朗读的纯文本：
 * 代码块和公式读出来没有意义，用简短提示代替；标记符号去掉。
 */
export function toSpeakable(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(?:```|$)/g, "\n（此处省略代码）\n")
    .replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]/g, "\n（此处省略公式）\n")
    .replace(/\$[^$\n]+\$|\\\([\s\S]*?\\\)/g, "公式")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>\n]+>/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/^\s*([-*_]\s*){3,}$/gm, "")
    .replace(/^[\s:|-]*\|[\s:|-]*$/gm, "")
    .replace(/\s*\|\s*/g, "，")
    .replace(/(\*\*|__|~~|[*`])/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const SENTENCE = /[^。！？!?；;\n]+[。！？!?；;]*|[。！？!?；;]+/g;
const CLAUSE = /[^，,、：:]+[，,、：:]*/g;

function splitLong(sentence: string, maxLength: number): string[] {
  if (sentence.length <= maxLength) return [sentence];
  const parts: string[] = [];
  let buffer = "";
  for (const clause of sentence.match(CLAUSE) ?? [sentence]) {
    if (buffer && buffer.length + clause.length > maxLength) {
      parts.push(buffer);
      buffer = "";
    }
    buffer += clause;
  }
  if (buffer) parts.push(buffer);
  return parts.flatMap((part) => {
    const pieces: string[] = [];
    for (let start = 0; start < part.length; start += maxLength) {
      pieces.push(part.slice(start, start + maxLength));
    }
    return pieces;
  });
}

/**
 * 按句子切开，逐句合成可以更快听到第一句。
 * 太短的句子并到后面一起合成，避免语气断断续续；太长的在逗号处再切。
 */
export function splitSentences(text: string, minLength = 12, maxLength = 100): string[] {
  const sentences = (text.match(SENTENCE) ?? [])
    .map((sentence) => sentence.trim())
    .filter((sentence) => /[\p{L}\p{N}]/u.test(sentence))
    .flatMap((sentence) => splitLong(sentence, maxLength));

  const chunks: string[] = [];
  let buffer = "";
  for (const sentence of sentences) {
    buffer = buffer ? `${buffer}${sentence}` : sentence;
    if (buffer.length >= minLength) {
      chunks.push(buffer);
      buffer = "";
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks;
}
