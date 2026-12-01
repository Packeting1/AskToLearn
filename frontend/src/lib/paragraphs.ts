export interface MarkdownSection {
  /** 这一段 Markdown 原文。 */
  text: string;
  /** 挂在这一段末尾的子会话 id，按传入顺序。 */
  childIds: string[];
}

export interface Anchor {
  id: string;
  /** 被引用的文字，用来找到气泡该插在哪一段后面。 */
  quote: string;
}

type Fence = "```" | "~~~" | "$$";

/** 代码围栏和独占一行的 $$（公式块）：里面的空行不算段落分隔。 */
function fenceMarker(line: string): Fence | undefined {
  const trimmed = line.trimStart();
  if (trimmed.startsWith("```")) return "```";
  if (trimmed.startsWith("~~~")) return "~~~";
  if (trimmed.trimEnd() === "$$") return "$$";
  return undefined;
}

/**
 * 按空行把 Markdown 切成段；代码块和公式块里的空行不算分隔。
 * 只有挂了子会话的回答才这样切：每一段单独渲染，宽松列表（项之间有空行）会被拆成几个列表，
 * 连续的多个空行也只算一个。
 */
export function sectionsOf(markdown: string): string[] {
  const sections: string[] = [];
  let current: string[] = [];
  let fence: Fence | undefined;

  const flush = () => {
    if (current.length > 0) sections.push(current.join("\n"));
    current = [];
  };

  for (const line of markdown.split("\n")) {
    const marker = fenceMarker(line);
    if (fence !== undefined) {
      current.push(line);
      if (marker === fence) fence = undefined;
      continue;
    }
    if (marker !== undefined) {
      fence = marker;
      current.push(line);
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    current.push(line);
  }
  flush();
  return sections;
}

/**
 * 只留字母和数字再比较：引用是渲染后摘出来的，和 Markdown 原文差着空白、
 * 加粗和行内代码的记号、表格竖线、列表序号这些符号，还有链接的地址 `](...)`。
 */
function normalize(text: string): string {
  return text.replace(/\]\([^)\s]*\)/g, "").replace(/[^\p{L}\p{N}]/gu, "");
}

const MATCH_CHARS = 30;

/**
 * 回答里有好几块正文（中间夹着工具、来源）时，每个锚点只能落在一块里：
 * 第一块含引用文字的；哪块都没有就落在最后一块。
 */
export function distributeAnchors(texts: string[], anchors: Anchor[]): Anchor[][] {
  const normalized = texts.map(normalize);
  const groups: Anchor[][] = texts.map(() => []);
  if (groups.length === 0) return groups;
  for (const anchor of anchors) {
    const needle = normalize(anchor.quote).slice(0, MATCH_CHARS);
    const index = needle === "" ? -1 : normalized.findIndex((text) => text.includes(needle));
    groups[index >= 0 ? index : groups.length - 1].push(anchor);
  }
  return groups;
}

/**
 * 把一段回答切成若干段，并把子会话的气泡挂在引用文字所在那一段的末尾。
 * 找不到引用文字时（选区跨段、或者选的是公式）挂到最后一段，至少点得到。
 */
export function splitAtAnchors(markdown: string, anchors: Anchor[]): MarkdownSection[] {
  const sections = sectionsOf(markdown).map((text) => ({ text, childIds: [] as string[] }));
  if (sections.length === 0) return sections;

  const orphans: string[] = [];
  for (const anchor of anchors) {
    const needle = normalize(anchor.quote).slice(0, MATCH_CHARS);
    const index =
      needle === ""
        ? -1
        : sections.findIndex((section) => normalize(section.text).includes(needle));
    if (index >= 0) sections[index].childIds.push(anchor.id);
    else orphans.push(anchor.id);
  }

  sections[sections.length - 1].childIds.push(...orphans);
  return sections;
}
