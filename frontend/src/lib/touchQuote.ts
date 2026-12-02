/**
 * 触屏上自己实现的选字：iOS 的原生选区会带一条不能改的「拷贝 / 查询 / 翻译」菜单，
 * 所以聊天区关掉系统选区，长按选一个词、再拖两端的圆点选半句话（见 `useSelectionQuote`）。
 *
 * 这里只放和浏览器打交道的小工具：从坐标找光标、按词边界对齐、把两端拼成 Range。
 */

export interface TouchPoint {
  node: Node;
  offset: number;
}

export interface HandlePoints {
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/** 选区的每一行（视口坐标），用来铺一层自己的浅色底。 */
export interface SelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 单词字符：字母、数字、下划线、组合符号（没有 Intl.Segmenter 时用它兜底）。 */
export function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}\p{M}_]/u.test(char);
}

/**
 * 按词切分：英文按空格和标点，中文按词（"泰勒 / 公式" 这样）。
 * Safari 14.1 起都有；没有就退回按字符判断。
 */
type Segment = { index: number; segment: string; isWordLike?: boolean };

/** tsconfig 的 lib 还没带 Intl.Segmenter 的类型，这里只声明用得到的那一点。 */
type SegmenterApi = new (
  locale?: string,
  options?: { granularity: "word" },
) => { segment: (text: string) => Iterable<Segment> };

const segmenter = (() => {
  try {
    const Api = (Intl as unknown as { Segmenter?: SegmenterApi }).Segmenter;
    return Api ? new Api(undefined, { granularity: "word" }) : null;
  } catch {
    return null;
  }
})();

function segmentsOf(text: string): Segment[] | null {
  if (!segmenter) return null;
  return Array.from(segmenter.segment(text));
}


/** 从 `caretRangeFromPoint` / `caretPositionFromPoint` 拿光标位置；不是文本节点就放弃。 */
export function pointAt(x: number, y: number): TouchPoint | null {
  if (typeof document === "undefined") return null;
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (typeof doc.caretRangeFromPoint === "function") {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) return textPoint(range.startContainer, range.startOffset);
  }
  if (typeof doc.caretPositionFromPoint === "function") {
    const position = doc.caretPositionFromPoint(x, y);
    if (position) return textPoint(position.offsetNode, position.offset);
  }
  return null;
}

function textPoint(node: Node, offset: number): TouchPoint | null {
  if (node.nodeType === Node.TEXT_NODE) return { node, offset };
  return null;
}

/**
 * 长按处所在的词：往两边扩到非单词字符。落在空白上时选左边那个词。
 * 找不到（点在空隙里）就返回 null。
 */
export function wordRangeAt(x: number, y: number): Range | null {
  const point = pointAt(x, y);
  if (!point) return null;
  const text = point.node.textContent ?? "";
  if (text.length === 0) return null;
  const offset = Math.min(Math.max(point.offset, 0), text.length);

  const parts = segmentsOf(text);
  if (parts) {
    // 光标停在词的右边界时算前一个词。
    const at = Math.min(offset, text.length - 1);
    const part = parts.find(
      (item) => at >= item.index && at < item.index + item.segment.length,
    );
    if (!part || part.isWordLike === false) return null;
    const range = document.createRange();
    range.setStart(point.node, part.index);
    range.setEnd(point.node, part.index + part.segment.length);
    return range;
  }

  if (!isWordChar(text[offset]) && !isWordChar(text[offset - 1])) return null;
  let start = offset;
  let end = offset;
  while (start > 0 && isWordChar(text[start - 1])) start -= 1;
  while (end < text.length && isWordChar(text[end])) end += 1;
  if (end <= start) return null;
  const range = document.createRange();
  range.setStart(point.node, start);
  range.setEnd(point.node, end);
  return range;
}

/**
 * 拖手柄时把光标对齐到词边界：拖右端就扩到下个词头，拖左端就退到这个词的头。
 * 英文按单词、中文按词（"泰勒 / 公式"），落在边界上不动。
 */
export function snapOffset(text: string, offset: number, side: "start" | "end"): number {
  const limit = Math.min(Math.max(offset, 0), text.length);
  if (limit === 0 || limit === text.length) return limit;

  const parts = segmentsOf(text);
  if (parts) {
    const boundary =
      side === "end"
        ? (parts.find((part) => part.index >= limit)?.index ?? text.length)
        : ([...parts].reverse().find((part) => part.index <= limit)?.index ?? 0);
    return boundary;
  }

  if (side === "end") {
    let index = limit;
    while (index < text.length && isWordChar(text[index])) index += 1;
    return index;
  }
  let index = limit;
  while (index > 0 && isWordChar(text[index - 1])) index -= 1;
  return index;
}

/** 把拖动得到的光标位置按词边界对齐；不是文本节点就原样返回。 */
export function snapPoint(point: TouchPoint, side: "start" | "end"): TouchPoint {
  const text = point.node.textContent ?? "";
  return { node: point.node, offset: snapOffset(text, point.offset, side) };
}

/** 两个端点拼成 Range；拖过头（终点跑到起点前面）时自动反过来。 */
export function rangeBetween(a: TouchPoint, b: TouchPoint): Range {
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  if (range.collapsed && (a.node !== b.node || a.offset !== b.offset)) {
    range.setStart(b.node, b.offset);
    range.setEnd(a.node, a.offset);
  }
  return range;
}

/** 两个圆点放在第一行开头和最后一行结尾（和 iOS 的手柄一样）。 */
export function handlePoints(range: Range): HandlePoints | undefined {
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 || rect.height > 0);
  if (rects.length === 0) {
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return undefined;
    return { start: { x: rect.left, y: rect.top }, end: { x: rect.right, y: rect.bottom } };
  }
  const first = rects[0];
  const last = rects[rects.length - 1];
  return { start: { x: first.left, y: first.top }, end: { x: last.right, y: last.bottom } };
}

/**
 * 选区的每一行框，用来画自己的浅色底。
 * CSS Custom Highlight API 在部分 WebView 里不上色（文本又设了 `user-select: none`），
 * 所以直接用 Range 的矩形铺一层，哪个浏览器都稳。最多 200 行，够一段引用了。
 */
export function selectionRects(range: Range): SelectionRect[] {
  const rects = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .slice(0, 200);
  return rects.map((rect) => ({
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
  }));
}
