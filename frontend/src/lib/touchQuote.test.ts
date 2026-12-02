// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";

import { handlePoints, rangeBetween, snapOffset, wordRangeAt } from "./touchQuote";

function stubCaret(node: Node, offset: number) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset);
  (document as unknown as { caretRangeFromPoint: () => Range }).caretRangeFromPoint = () => range;
}

afterEach(() => {
  delete (document as unknown as { caretRangeFromPoint?: unknown }).caretRangeFromPoint;
  document.body.innerHTML = "";
});

describe("snapOffset", () => {
  it("拖右端扩到词尾，拖左端退到词头", () => {
    const text = "alpha beta gamma";
    expect(snapOffset(text, 7, "end")).toBe(10);
    expect(snapOffset(text, 7, "start")).toBe(6);
    expect(snapOffset(text, 12, "end")).toBe(16);
    expect(snapOffset(text, 12, "start")).toBe(11);
  });

  it("中文按词对齐，英文按单词", () => {
    // Intl.Segmenter 把「泰勒公式」切成「泰勒 / 公式」
    expect(snapOffset("泰勒公式", 3, "end")).toBe(4);
    expect(snapOffset("泰勒公式", 3, "start")).toBe(2);
    expect(snapOffset("泰勒公式", 2, "end")).toBe(2);
  });

  it("落在空格上时停在边界", () => {
    expect(snapOffset("alpha beta", 5, "end")).toBe(5);
    expect(snapOffset("alpha beta", 5, "start")).toBe(5);
  });

  it("越界的偏移夹到两端", () => {
    expect(snapOffset("abc", -5, "end")).toBe(0);
    expect(snapOffset("abc", 99, "start")).toBe(3);
  });
});

describe("wordRangeAt", () => {
  it("选出手指下的整词", () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "alpha beta gamma";
    document.body.append(paragraph);
    stubCaret(paragraph.firstChild!, 7);

    const range = wordRangeAt(10, 10);
    expect(range?.toString()).toBe("beta");
  });

  it("中文长按选一个词，不是整句", () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "泰勒公式把函数展开";
    document.body.append(paragraph);
    stubCaret(paragraph.firstChild!, 2);

    expect(wordRangeAt(10, 10)?.toString()).toBe("公式");
  });

  it("点在空白处返回 null", () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "alpha beta";
    document.body.append(paragraph);
    stubCaret(paragraph.firstChild!, 5);

    expect(wordRangeAt(10, 10)).toBeNull();
  });
});

describe("rangeBetween", () => {
  it("终点在起点前面时自动反过来", () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "alpha beta";
    document.body.append(paragraph);
    const node = paragraph.firstChild!;

    const forward = rangeBetween({ node, offset: 0 }, { node, offset: 5 });
    expect(forward.toString()).toBe("alpha");
    const backward = rangeBetween({ node, offset: 5 }, { node, offset: 0 });
    expect(backward.toString()).toBe("alpha");
    expect(backward.startOffset).toBe(0);
  });
});

describe("handlePoints", () => {
  it("没有布局信息时不画圆点（由样式兜底）", () => {
    const paragraph = document.createElement("p");
    paragraph.textContent = "alpha";
    document.body.append(paragraph);
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    expect(handlePoints(range)).toBeUndefined();
  });
});
