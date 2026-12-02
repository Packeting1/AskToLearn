/** 会话搜索的文本匹配：不区分大小写，空白折叠成一个空格（换行和空格不影响命中）。 */

export function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, " ");
}

/** 小写后长度必须和原文一致，否则下标对不上原文（个别字符小写会变长，那几个字符保持原样）。 */
function fold(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  return text.replace(/[\s\S]/gu, (char) => {
    const small = char.toLowerCase();
    return small.length === char.length ? small : char;
  });
}

export function includesFold(text: string, query: string): boolean {
  const needle = normalizeQuery(query);
  return needle !== "" && fold(text.replace(/\s+/g, " ")).includes(fold(needle));
}

/** 围绕第一处命中截一小段，两头被截断时补省略号；没有命中返回 undefined。 */
export function snippetAround(text: string, query: string, radius = 24): string | undefined {
  const needle = normalizeQuery(query);
  if (!needle) return undefined;
  const flat = text.replace(/\s+/g, " ");
  const at = fold(flat).indexOf(fold(needle));
  if (at < 0) return undefined;
  const start = Math.max(0, at - radius);
  const end = Math.min(flat.length, at + needle.length + radius * 2);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`;
}

export interface HighlightPart {
  text: string;
  hit: boolean;
}

/** 把文字按命中处拆开，界面里命中的部分加高亮。 */
export function splitHighlight(text: string, query: string): HighlightPart[] {
  const needle = normalizeQuery(query);
  if (!needle) return [{ text, hit: false }];
  const haystack = fold(text);
  const target = fold(needle);
  const parts: HighlightPart[] = [];
  let cursor = 0;
  for (let at = haystack.indexOf(target); at >= 0; at = haystack.indexOf(target, cursor)) {
    if (at > cursor) parts.push({ text: text.slice(cursor, at), hit: false });
    parts.push({ text: text.slice(at, at + target.length), hit: true });
    cursor = at + target.length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });
  return parts.length > 0 ? parts : [{ text, hit: false }];
}
