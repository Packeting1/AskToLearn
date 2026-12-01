import { describe, expect, it } from "vitest";

import { SpeechStream } from "./speechStream";

describe("SpeechStream", () => {
  it("边生成边切出完整句子", () => {
    const stream = new SpeechStream();
    expect(stream.push("我们先看定义，极限")).toEqual([]);
    expect(stream.push("描述函数的变化趋势。然后")).toEqual(["我们先看定义，极限描述函数的变化趋势。"]);
    expect(stream.push("看第二句。")).toEqual([]);
    expect(stream.flush()).toEqual(["然后看第二句。"]);
  });

  it("太短的句子并到下一句一起读", () => {
    const stream = new SpeechStream();
    expect(stream.push("好。这一步先求导，再代入。最后得到结果。")).toEqual([
      "好。这一步先求导，再代入。",
    ]);
    expect(stream.flush()).toEqual(["最后得到结果。"]);
  });

  it("代码块不念，只留一句提示", () => {
    const stream = new SpeechStream();
    expect(stream.push("代码如下：\n```python\nprint(1)\n")).toEqual([]);
    expect(stream.push("```\n然后求导。")).toEqual(["代码如下：（此处省略代码）"]);
    expect(stream.flush()).toEqual(["然后求导。"]);
  });

  it("行内公式转成中文念出来", () => {
    const stream = new SpeechStream();
    expect(stream.push("设 $x^2$ 为二次项。")).toEqual(["设 x 的平方 为二次项。"]);
  });

  it("独立公式单独成句，半截公式等下一块", () => {
    const stream = new SpeechStream();
    expect(stream.push("$$\n\\int_0^1 x dx\n$$\n")).toEqual(["从 0 到 1 积分 x dx"]);

    const pending = new SpeechStream();
    expect(pending.push("设 $x^2$ 与 $y")).toEqual([]);
    expect(pending.flush()).toEqual(["设 x 的平方 与 y"]);
  });

  it("\\(...\\) 和 \\[...\\] 写法的公式也等收尾再念，跨块到达也一样", () => {
    const inline = new SpeechStream();
    expect(inline.push("设 \\(x^2")).toEqual([]);
    expect(inline.push("\\) 为二次项。")).toEqual(["设 x 的平方 为二次项。"]);

    const display = new SpeechStream();
    expect(display.push("如下：\\[\n\\int_0^1 x dx\n")).toEqual([]);
    expect(display.push("\\]\n")).toEqual(["如下：从 0 到 1 积分 x dx"]);
  });

  it("没有收尾的 $ 只是美元符号，到换行就当普通文字，不拖住后面的朗读", () => {
    const stream = new SpeechStream();
    expect(stream.push("这本书卖 $5 元，很便宜。\n")).toEqual(["这本书卖 $5 元，很便宜。"]);
    expect(stream.push("再看下一句话，内容足够长。")).toEqual(["再看下一句话，内容足够长。"]);
  });

  it("结尾正好是行内公式的收尾符时，生成结束照常读出", () => {
    const stream = new SpeechStream();
    expect(stream.push("答案是 $x^2$")).toEqual([]);
    expect(stream.flush()).toEqual(["答案是 x 的平方"]);
  });

  it("英文缩写后面的句号不算句末", () => {
    const stream = new SpeechStream();
    expect(stream.push("Dr. Smith 讲了很久")).toEqual([]);
    expect(stream.flush()).toEqual(["Dr. Smith 讲了很久"]);
  });

  it("没有句末标点时按换行切句", () => {
    const stream = new SpeechStream();
    expect(stream.push("第一行内容足够长一些了吧\n第二行内容也足够长")).toEqual([
      "第一行内容足够长一些了吧",
    ]);
    expect(stream.flush()).toEqual(["第二行内容也足够长"]);
  });

  it("太长的句子在逗号处切，只有标点或空白的片段丢掉", () => {
    const stream = new SpeechStream();
    const long = "这是一个很长的句子，" + "包含很多个分句，".repeat(30) + "最后结束。";
    const chunks = stream.push(long);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 100)).toBe(true);
    expect(chunks.join("")).toBe(long);

    const empty = new SpeechStream();
    expect(empty.push("。。！？ \n\n")).toEqual([]);
    expect(empty.flush()).toEqual([]);
  });

  it("没有标点的超长文本被切开，并保证每段不超过上限", () => {
    const stream = new SpeechStream();
    const first = stream.push("字".repeat(250));
    expect(first.map((sentence) => sentence.length)).toEqual([100, 100]);
    expect(stream.flush().map((sentence) => sentence.length)).toEqual([50]);
  });

  it("空输入不产生朗读内容", () => {
    const stream = new SpeechStream();
    expect(stream.push("")).toEqual([]);
    expect(stream.push("   \n\n ")).toEqual([]);
    expect(stream.flush()).toEqual([]);
  });
});
