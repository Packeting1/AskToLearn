import { texToSpeech } from "./mathSpeech";
import { splitLong, toSpeakable } from "./speech";

/** 太短的句子攒着，和下一句一起合成，语气不会断断续续。 */
export const MIN_SENTENCE_CHARS = 12;
/** 一直没有句末标点时，最长攒到这么多字就要切。 */
export const MAX_SENTENCE_CHARS = 100;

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
    if (this.mode !== "text") {
      const spoken = texToSpeech(this.math);
      this.math = "";
      if (spoken) this.buffer += ` ${spoken} `;
      if (this.mode === "fence") this.buffer += "\n（此处省略代码）\n";
      this.mode = "text";
    }
    if (this.cursor < this.raw.length) {
      this.buffer += this.raw.slice(this.cursor);
      this.cursor = this.raw.length;
    }
    const tail = toSpeakable(this.buffer);
    const merged = `${this.chunk}${tail}`.trim();
    this.buffer = "";
    this.chunk = "";
    this.raw = "";
    this.cursor = 0;
    if (!merged) return [];
    return splitLong(merged, MAX_SENTENCE_CHARS).filter((piece) => /[\p{L}\p{N}]/u.test(piece));
  }

  private advance(): void {
    const raw = this.raw;
    const limit = safeLimit(raw);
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
        const delimiter = this.mode === "display" ? "$$" : "$";
        const end = raw.indexOf(delimiter, this.cursor);
        if (end < 0 || end >= limit) {
          this.math += raw.slice(this.cursor, limit);
          this.cursor = limit;
          return;
        }
        this.math += raw.slice(this.cursor, end);
        this.cursor = end + delimiter.length;
        const spoken = texToSpeech(this.math);
        this.math = "";
        if (this.mode === "display") {
          this.buffer += `\n${spoken || "（此处省略公式）"}\n`;
          this.mode = "text";
          continue;
        }
        this.mode = "text";
        this.buffer += ` ${spoken} `;
        continue;
      }
      if (raw.startsWith("```", this.cursor)) {
        this.cursor += 3;
        this.mode = "fence";
        continue;
      }
      if (raw.startsWith("$$", this.cursor) || raw.startsWith("\\[", this.cursor)) {
        this.cursor += 2;
        this.mode = "display";
        this.math = "";
        continue;
      }
      if (raw[this.cursor] === "$" || raw.startsWith("\\(", this.cursor)) {
        this.cursor += raw[this.cursor] === "$" ? 1 : 2;
        this.mode = "inline";
        this.math = "";
        continue;
      }
      this.buffer += raw[this.cursor];
      this.cursor += 1;
    }
  }

  private drain(): string[] {
    const out: string[] = [];
    const take = (spoken: string) => {
      for (const piece of splitLong(spoken.trim(), MAX_SENTENCE_CHARS)) {
        const clean = piece.trim();
        // 只有标点或空白的片段不送去合成。
        if (clean && /[\p{L}\p{N}]/u.test(clean)) out.push(clean);
      }
    };

    let rest = this.buffer;
    while (rest) {
      const end = sentenceEnd(rest);
      if (!end) break;
      const candidate = toSpeakable(rest.slice(0, end));
      rest = rest.slice(end);
      this.chunk += candidate;
      if (this.chunk.trim().length >= MIN_SENTENCE_CHARS) {
        take(this.chunk);
        this.chunk = "";
      }
    }
    this.buffer = rest;

    // 一直没有句末标点：在逗号、顿号或空格处切开，别让一句话无限等下去。
    while (this.buffer.length > MAX_SENTENCE_CHARS) {
      const cut = softBreak(this.buffer, MAX_SENTENCE_CHARS);
      this.chunk += toSpeakable(this.buffer.slice(0, cut));
      this.buffer = this.buffer.slice(cut);
      take(this.chunk);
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
