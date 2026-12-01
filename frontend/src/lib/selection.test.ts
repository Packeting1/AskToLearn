// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { MAX_QUOTE_CHARS } from "./quote";
import { rangeToQuote, selectedQuote } from "./selection";

const INLINE_MATH = `<span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">x2</span></span>`;

function mount(html: string): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  return container;
}

function select(element: Element): Range {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range;
}

describe("rangeToQuote", () => {
  it("段落之间空一行，去掉首尾空白", () => {
    const container = mount("<p>第一段</p><p>第二段</p>");
    expect(rangeToQuote(select(container))).toBe("第一段\n\n第二段");
  });

  it("行内公式换回 $...$，不重复 KaTeX 的排版文本", () => {
    const container = mount(`<p>已知 ${INLINE_MATH}，求极限</p>`);
    expect(rangeToQuote(select(container))).toBe("已知 $x^2$，求极限");
  });

  it("独立公式用 $$...$$", () => {
    const container = mount(
      `<div class="katex-display"><span class="katex"><span class="katex-mathml"><math><annotation encoding="application/x-tex">\\int_0^1 x\\,dx</annotation></math></span><span class="katex-html">∫01x dx</span></span></div>`,
    );
    expect(rangeToQuote(select(container))).toBe("$$\\int_0^1 x\\,dx$$");
  });

  it("跳过读屏专用的 sr-only 占位文字（公式加载中会写 Loading）", () => {
    const container = mount('<p>已知 <span class="math-inline-wrapper"><span class="sr-only">Loading</span></span> 求极限</p>');
    const quote = rangeToQuote(select(container));
    expect(quote).not.toContain("Loading");
    expect(quote.startsWith("已知")).toBe(true);
    expect(quote.endsWith("求极限")).toBe(true);
  });

  it("列表项写成 Markdown 列表", () => {
    const container = mount("<ul><li>一</li><li>二</li></ul>");
    expect(rangeToQuote(select(container))).toBe("- 一\n- 二");
  });

  it("表格按行摘录，单元格用制表符分开", () => {
    const container = mount("<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table>");
    expect(rangeToQuote(select(container))).toBe("a\tb\n1\t2");
  });
});

describe("selectedQuote", () => {
  it("选区内没有内容、或选在消息区外面时不算引用", () => {
    const container = mount("<p>正文</p>");
    const outside = mount("<p>别的地方</p>");

    const collapsed = document.createRange();
    collapsed.setStart(container.firstChild as Node, 0);
    collapsed.collapse(true);
    expect(selectedQuote(container, { isCollapsed: true, rangeCount: 1, getRangeAt: () => collapsed } as unknown as Selection)).toBeUndefined();

    const range = select(outside);
    expect(selectedQuote(container, { isCollapsed: false, rangeCount: 1, getRangeAt: () => range } as unknown as Selection)).toBeUndefined();
  });

  it("引用过长时截断", () => {
    const container = mount(`<p>${"字".repeat(MAX_QUOTE_CHARS + 100)}</p>`);
    const range = select(container);
    const quote = selectedQuote(container, {
      isCollapsed: false,
      rangeCount: 1,
      getRangeAt: () => range,
    } as unknown as Selection);
    expect(quote).toHaveLength(MAX_QUOTE_CHARS + 1);
    expect(quote?.endsWith("…")).toBe(true);
  });
});
