import { texToSpeech } from "./mathSpeech";

/** 独立公式和行内公式：`$$...$$`、`\[...\]`、`$...$`、`\(...\)`。 */
const MATH = /\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\$([^$\n]+?)\$|\\\(([\s\S]*?)\\\)/g;

function speakMath(tex: string, display: boolean): string {
  const spoken = texToSpeech(tex);
  if (spoken) return ` ${spoken} `;
  return display ? "\n（此处省略公式）\n" : " ";
}

/**
 * 把回答的 Markdown 整理成适合朗读的纯文本：
 * 代码块读出来没有意义，用简短提示代替；公式转成中文再念（见 `mathSpeech.ts`）；标记符号去掉。
 */
export function toSpeakable(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(?:```|$)/g, "\n（此处省略代码）\n")
    .replace(MATH, (_match, displayDollar, displayBracket, inlineDollar, inlineParen) => {
      const display = displayDollar !== undefined || displayBracket !== undefined;
      const tex = displayDollar ?? displayBracket ?? inlineDollar ?? inlineParen ?? "";
      return speakMath(tex, display);
    })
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

const CLAUSE = /[^，,、：:]+[，,、：:]*/g;

/** 一句话太长时先按逗号切，再按字数硬切，保证每段不超过 `maxLength`。 */
export function splitLong(sentence: string, maxLength: number): string[] {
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
