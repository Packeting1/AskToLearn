import { describe, expect, it } from "vitest";

import { splitSentences, toSpeakable } from "./speech";

describe("toSpeakable", () => {
  it("去掉标题、加粗、列表和链接的标记", () => {
    const text = toSpeakable("## 步骤\n\n- **先**求导\n1. 再[看这里](https://x.com)代入");
    expect(text).toBe("步骤\n先求导\n再看这里代入");
  });

  it("用提示代替代码块，包括没写完的代码块", () => {
    expect(toSpeakable("看代码：\n```python\nprint(1)\n```\n结束")).toContain("此处省略代码");
    expect(toSpeakable("看代码：\n```python\nprint(1)")).not.toContain("print");
  });

  it("不朗读公式：行内读作“公式”，独立公式省略", () => {
    const text = toSpeakable("设 $x^2$ 与 \\(y\\)：\n\n$$\n\\int_0^1 x\\,dx\n$$\n\n\\[ a=b \\]\n完");
    expect(text).toContain("设 公式 与 公式");
    expect(text).not.toContain("\\int");
    expect(text).not.toContain("a=b");
    expect(text.match(/此处省略公式/g)).toHaveLength(2);
  });

  it("表格只保留文字", () => {
    const text = toSpeakable("| 函数 | 展开 |\n|---|---|\n| sin x | x |");
    expect(text).not.toContain("|");
    expect(text).not.toContain("---");
    expect(text).toContain("函数");
    expect(text).toContain("sin x");
  });

  it("去掉 HTML 标签", () => {
    expect(toSpeakable("<b>重点</b>在这里")).toBe("重点在这里");
  });
});

describe("splitSentences", () => {
  it("按句末标点切分，并把过短的句子并到下一句", () => {
    expect(splitSentences("好的。我们先看定义。极限描述函数的变化趋势。", 6)).toEqual([
      "好的。我们先看定义。",
      "极限描述函数的变化趋势。",
    ]);
  });

  it("没有句末标点时按换行切分", () => {
    expect(splitSentences("第一行内容比较长一些\n第二行内容也比较长", 5)).toEqual([
      "第一行内容比较长一些",
      "第二行内容也比较长",
    ]);
  });

  it("太长的句子在逗号处再切，且每段不超过上限", () => {
    const long = "这是一个很长的句子，" + "包含很多个分句，".repeat(30) + "最后结束。";
    const chunks = splitSentences(long, 5, 40);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 40)).toBe(true);
    expect(chunks.join("")).toBe(long);
  });

  it("没有任何标点的超长文本也会被硬切", () => {
    const chunks = splitSentences("字".repeat(250), 5, 100);
    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 50]);
  });

  it("丢弃只有标点的片段，空文本返回空数组", () => {
    expect(splitSentences("。。！？")).toEqual([]);
    expect(splitSentences("")).toEqual([]);
  });

  it("末尾不足最小长度的内容仍会保留", () => {
    expect(splitSentences("这是一段足够长的开头内容。好。", 8)).toEqual([
      "这是一段足够长的开头内容。",
      "好。",
    ]);
  });
});
