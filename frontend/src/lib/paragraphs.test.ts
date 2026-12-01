import { describe, expect, it } from "vitest";

import { sectionsOf, splitAtAnchors } from "./paragraphs";

describe("sectionsOf", () => {
  it("按空行切段，段内换行保留", () => {
    expect(sectionsOf("第一段\n还是第一段\n\n第二段")).toEqual(["第一段\n还是第一段", "第二段"]);
    expect(sectionsOf("只有一段")).toEqual(["只有一段"]);
    expect(sectionsOf("  ")).toEqual([]);
  });

  it("代码块里的空行不算分隔", () => {
    const markdown = "看代码：\n\n```python\na = 1\n\nb = 2\n```\n\n完毕";
    expect(sectionsOf(markdown)).toEqual(["看代码：", "```python\na = 1\n\nb = 2\n```", "完毕"]);
  });

  it("没闭合的代码块一直吃到结尾", () => {
    expect(sectionsOf("```\na\n\nb")).toEqual(["```\na\n\nb"]);
  });
});

describe("splitAtAnchors", () => {
  const markdown = "第一段讲极限。\n\n第二段讲导数，这里有一段被引用的话。\n\n第三段收尾。";

  it("气泡挂在引用文字所在那一段的末尾", () => {
    const sections = splitAtAnchors(markdown, [{ id: "c1", quote: "这里有一段被引用的话" }]);

    expect(sections.map((section) => section.childIds)).toEqual([[], ["c1"], []]);
    expect(sections.map((section) => section.text)).toEqual([
      "第一段讲极限。",
      "第二段讲导数，这里有一段被引用的话。",
      "第三段收尾。",
    ]);
  });

  it("忽略空白差异；同一段上的多个气泡保持传入顺序", () => {
    const sections = splitAtAnchors(markdown, [
      { id: "c1", quote: "第二段讲导数，\n这里" },
      { id: "c2", quote: "第三段收尾" },
    ]);

    expect(sections[1].childIds).toEqual(["c1"]);
    expect(sections[2].childIds).toEqual(["c2"]);
  });

  it("找不到引用文字时挂到最后一段", () => {
    const sections = splitAtAnchors(markdown, [{ id: "c1", quote: "压根没有这句话" }]);

    expect(sections[2].childIds).toEqual(["c1"]);
  });

  it("没有正文时没有段", () => {
    expect(splitAtAnchors("", [{ id: "c1", quote: "x" }])).toEqual([]);
  });
});
