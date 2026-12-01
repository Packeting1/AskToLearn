import { texToSpeech } from "./mathSpeech";
import { splitLong, toSpeakable } from "./speech";

/** 太短的句子攒着，和下一句一起合成，语气不会断断续续。 */
const MIN_SENTENCE_CHARS = 12;
/** 一直没有句末标点时，最长攒到这么多字就要切。 */
const MAX_SENTENCE_CHARS = 100;

const STOPS = new Set(["。", "！", "？", "!", "?", "；", ";", "\n"]);
const ABBREVIATIONS = new Set([
  "Mr",
  "Mrs",
  "Ms",
  "Dr",
  "Prof",
  "St",
  "vs",
  "etc",
  "Fig",
  "Eq",
  "No",
  "cf",
  "e.g",
  "i.e",
]);
const SOFT_BREAKS = new Set(["，", ",", "、", "：", ":", "；", ";"]);
const MARKERS = ["```", "$$", "\\[", "\\("];
/** 公式的开头和收尾；`$$` 要排在 `$` 前面才不会被当成两个行内公式。 */
const MATH_DELIMITERS = [
  ["$$", "$$"],
  ["\\[", "\\]"],
  ["\\(", "\\)"],
  ["$", "$"],
] as const;

/** 太长的句子切开；只有标点或空白的片段不送去合成。 */
function pieces(spoken: string): string[] {
  return splitLong(spoken.trim(), MAX_SENTENCE_CHARS)
    .map((piece) => piece.trim())
    .filter((piece) => /[\p{L}\p{N}]/u.test(piece));
}

function sentenceEnd(text: string): number {
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (STOPS.has(char)) return index + 1;
    if (char !== ".") continue;
    const next = text[index + 1];
    // 句号后面还没内容时先不切：3.14 的小数点、Dr. 的缩写在下一块才看得出来。
    if (next === undefined) return 0;
    if (!/\s/.test(next)) continue;
    const word = text.slice(0, index).match(/([A-Za-z.]+)$/)?.[1] ?? "";
    if (ABBREVIATIONS.has(word)) continue;
    return index + 1;
  }
  return 0;
}

function softBreak(text: string, max: number): number {
  for (let index = Math.min(max, text.length) - 1; index > 0; index--) {
    if (SOFT_BREAKS.has(text[index])) return index + 1;
  }
  const space = text.lastIndexOf(" ", max - 1);
  return space > 0 ? space + 1 : Math.min(max, text.length);
}

/**
 * 把还在生成中的 Markdown 按句子切开，边生成边送去合成。
 *
 * 代码块整段跳过（只留一句提示），`$...$` 和 `$$...$$` 收齐后转成中文再念；
 * 没闭合的公式、没写完的代码块会等下一块增量，不会把半截 TeX 念出来。
 */
export class SpeechStream {
  private raw = "";
  private cursor = 0;
  private mode: "text" | "fence" | "inline" | "display" = "text";
  private math = "";
  /** 当前公式的收尾符，和它的开头配对。 */
  private closer = "";
  /** 已经清理过、等着切句的正文。 */
  private buffer = "";
  /** 攒着还没够长的句子。 */
  private chunk = "";

  push(delta: string): string[] {
    if (!delta) return [];
    this.raw += delta;
    this.advance();
    return this.drain();
  }

  /** 生成结束：剩下的不管有没有句末标点都读出去。 */
  flush(): string[] {
    // 结尾处留着等下文的半个分隔符，到这里不会再有下文了。
    this.advance(true);
    if (this.mode === "fence") {
      this.buffer += "\n（此处省略代码）\n";
      this.mode = "text";
    } else if (this.mode !== "text") {
      this.closeMath();
    }
    const out = pieces(`${this.chunk}${toSpeakable(this.buffer)}`);
    this.buffer = "";
    this.chunk = "";
    this.raw = "";
    this.cursor = 0;
    return out;
  }

  /** 把公式收尾：转成中文放进正文。 */
  private closeMath(): void {
    const spoken = texToSpeech(this.math);
    this.math = "";
    this.buffer += this.mode === "display" ? `\n${spoken || "（此处省略公式）"}\n` : ` ${spoken} `;
    this.mode = "text";
  }

  private advance(final = false): void {
    const raw = this.raw;
    const limit = final ? raw.length : safeLimit(raw);
    while (this.cursor < limit) {
      if (this.mode === "fence") {
        const end = raw.indexOf("```", this.cursor);
        if (end < 0 || end >= limit) {
          this.cursor = limit;
          return;
        }
        this.cursor = end + 3;
        this.mode = "text";
        this.buffer += "\n（此处省略代码）\n";
        continue;
      }
      if (this.mode !== "text") {
        const found = raw.indexOf(this.closer, this.cursor);
        const end = found >= 0 && found < limit ? found : -1;
        // 行内的 $ 不跨行（和 toSpeakable 一致）：到换行还没收尾，说明它只是个美元符号，如 "$5"。
        const newline = this.closer === "$" ? raw.indexOf("\n", this.cursor) : -1;
        if (newline >= 0 && newline < limit && (end < 0 || newline < end)) {
          this.buffer += `$${this.math}${raw.slice(this.cursor, newline)}`;
          this.math = "";
          this.cursor = newline;
          this.mode = "text";
          continue;
        }
        if (end < 0) {
          this.math += raw.slice(this.cursor, limit);
          this.cursor = limit;
          return;
        }
        this.math += raw.slice(this.cursor, end);
        this.cursor = end + this.closer.length;
        this.closeMath();
        continue;
      }
      if (raw.startsWith("```", this.cursor)) {
        this.cursor += 3;
        this.mode = "fence";
        continue;
      }
      const delimiter = MATH_DELIMITERS.find(([open]) => raw.startsWith(open, this.cursor));
      if (delimiter) {
        const [open, close] = delimiter;
        this.cursor += open.length;
        this.mode = open === "$$" || open === "\\[" ? "display" : "inline";
        this.closer = close;
        this.math = "";
        continue;
      }
      this.buffer += raw[this.cursor];
      this.cursor += 1;
    }
  }

  private drain(): string[] {
    const out: string[] = [];
    let rest = this.buffer;
    while (rest) {
      const end = sentenceEnd(rest);
      if (!end) break;
      const candidate = toSpeakable(rest.slice(0, end));
      rest = rest.slice(end);
      this.chunk += candidate;
      if (this.chunk.trim().length >= MIN_SENTENCE_CHARS) {
        out.push(...pieces(this.chunk));
        this.chunk = "";
      }
    }
    this.buffer = rest;

    // 一直没有句末标点：在逗号、顿号或空格处切开，别让一句话无限等下去。
    while (this.buffer.length > MAX_SENTENCE_CHARS) {
      const cut = softBreak(this.buffer, MAX_SENTENCE_CHARS);
      this.chunk += toSpeakable(this.buffer.slice(0, cut));
      this.buffer = this.buffer.slice(cut);
      out.push(...pieces(this.chunk));
      this.chunk = "";
    }
    return out;
  }
}

/** 末尾可能是半个分隔符，先留着，等下一块增量再判断。 */
function safeLimit(raw: string): number {
  let limit = raw.length;
  for (const marker of MARKERS) {
    for (let size = marker.length - 1; size > 0; size--) {
      if (raw.endsWith(marker.slice(0, size))) limit = Math.min(limit, raw.length - size);
    }
  }
  return Math.max(limit, 0);
}
