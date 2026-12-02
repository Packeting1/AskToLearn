import { describe, expect, it } from "vitest";

import { includesFold, normalizeQuery, snippetAround, splitHighlight } from "./search";

describe("includesFold", () => {
  it("不区分大小写，空白折叠", () => {
    expect(includesFold("Taylor 公式\n展开", "taylor")).toBe(true);
    expect(includesFold("a  b", "A B")).toBe(true);
    expect(includesFold("极限", "导数")).toBe(false);
  });

  it("空查询不命中任何东西", () => {
    expect(includesFold("anything", "   ")).toBe(false);
    expect(normalizeQuery("  a   b ")).toBe("a b");
  });
});

describe("snippetAround", () => {
  it("命中在开头时只在末尾补省略号", () => {
    const text = `极限的定义${"。".repeat(80)}`;
    const snippet = snippetAround(text, "极限");
    expect(snippet?.startsWith("极限")).toBe(true);
    expect(snippet?.endsWith("…")).toBe(true);
    expect(snippet?.length).toBeLessThan(80);
  });

  it("命中在中间时两头都截断，仍包含关键词", () => {
    const text = `${"前".repeat(100)}泰勒公式${"后".repeat(100)}`;
    const snippet = snippetAround(text, "泰勒");
    expect(snippet?.startsWith("…")).toBe(true);
    expect(snippet?.endsWith("…")).toBe(true);
    expect(snippet).toContain("泰勒公式");
  });

  it("换行折成空格，没命中返回 undefined", () => {
    expect(snippetAround("第一行\n\n第二行", "第一行 第二")).toBe("第一行 第二行");
    expect(snippetAround("没有", "极限")).toBeUndefined();
  });
});

describe("splitHighlight", () => {
  it("把每处命中单独拆出来，保留原文大小写", () => {
    expect(splitHighlight("Foo bar foo", "foo")).toEqual([
      { text: "Foo", hit: true },
      { text: " bar ", hit: false },
      { text: "foo", hit: true },
    ]);
  });

  it("没有命中或空查询时原样返回", () => {
    expect(splitHighlight("abc", "x")).toEqual([{ text: "abc", hit: false }]);
    expect(splitHighlight("abc", "")).toEqual([{ text: "abc", hit: false }]);
  });
});
