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

function fenceMarker(line: string): "```" | "~~~" | undefined {
  const trimmed = line.trimStart();
  if (trimmed.startsWith("```")) return "```";
  if (trimmed.startsWith("~~~")) return "~~~";
  return undefined;
}

/**
 * 按空行把 Markdown 切成段；代码块里的空行不算分隔，切出来拼回去还是原文。
 * 切点只落在段落边界，所以每一段单独渲染也不会把语法弄坏。
 */
export function sectionsOf(markdown: string): string[] {
  const sections: string[] = [];
  let current: string[] = [];
  let fence: "```" | "~~~" | undefined;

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

/** 忽略空白再比较：引用是渲染后摘出来的，和 Markdown 原文的空行、缩进对不上。 */
function normalize(text: string): string {
  return text.replace(/\s+/g, "");
}

const MATCH_CHARS = 30;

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
