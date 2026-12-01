import { limitQuote } from "./quote";

/** 块级元素在摘录里换一行。 */
const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "BLOCKQUOTE",
  "DD",
  "DIV",
  "DL",
  "DT",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
  "TBODY",
  "TFOOT",
  "THEAD",
  "TR",
  "UL",
]);

/** 公式的 TeX 原文写在 KaTeX 的 annotation 里，用户看到的是排版结果。 */
function katexSource(element: Element): string | undefined {
  const annotation = element.querySelector('annotation[encoding="application/x-tex"]');
  const tex = annotation?.textContent?.trim();
  return tex || undefined;
}

function isDisplayMath(element: Element): boolean {
  return (
    element.closest(".katex-display") !== null ||
    element.closest('[data-node-type="math_block"]') !== null
  );
}

function nodeText(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? "";
  if (node.nodeType !== 1) return "";

  const element = node as Element;
  // sr-only 是给读屏软件的辅助文字（公式加载中会塞一句 "Loading"），用户看不见，也不要进引用。
  if (element.classList.contains("sr-only")) return "";
  if (element.classList.contains("katex")) {
    const tex = katexSource(element);
    // 先把公式换回 TeX，再让 markstream 重新渲染，引用里才能看到正常公式。
    if (tex) return isDisplayMath(element) ? `$$${tex}$$` : `$${tex}$`;
  }
  if (element.tagName === "BR") return "\n";

  let text = "";
  for (const child of Array.from(element.childNodes)) text += nodeText(child);

  // 列表项和表格行写成 Markdown 的样子，引用里更容易读。
  if (element.tagName === "LI") return `\n- ${text.trim()}`;
  if (element.tagName === "TR") return `\n${text.trim()}`;
  if (element.tagName === "TD" || element.tagName === "TH") return `${text.trim()}\t`;
  return BLOCK_TAGS.has(element.tagName) ? `\n${text}\n` : text;
}

function tidy(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 把选中范围变成可以直接拼进提问的纯文本。 */
export function rangeToQuote(range: Range): string {
  const container = document.createElement("div");
  container.append(range.cloneContents());
  return tidy(nodeText(container));
}

/**
 * 选中的文字；选择不在消息区、只点了一下没选内容、或者选中的只有空白时返回 undefined。
 * 只是读选择，不改动页面上的选区。
 */
export function selectedQuote(
  container: HTMLElement | null,
  selection?: Selection | null,
): string | undefined {
  if (!container) return undefined;
  const current = selection ?? (typeof window === "undefined" ? null : window.getSelection());
  if (!current || current.isCollapsed || current.rangeCount === 0) return undefined;
  const range = current.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return undefined;
  const quote = limitQuote(rangeToQuote(range));
  return quote || undefined;
}

export interface SelectionAnchor {
  /** 选区顶部在视口里的位置。 */
  top: number;
  bottom: number;
  /** 选区水平中心。 */
  center: number;
}

export function selectionAnchor(selection: Selection | null): SelectionAnchor | undefined {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return undefined;
  return { top: rect.top, bottom: rect.bottom, center: rect.left + rect.width / 2 };
}
