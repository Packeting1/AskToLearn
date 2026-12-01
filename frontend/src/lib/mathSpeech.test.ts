import { describe, expect, it } from "vitest";

import { texToSpeech } from "./mathSpeech";

describe("texToSpeech", () => {
  it("上下标读成平方、立方和次方", () => {
    expect(texToSpeech("x^2 + y_0")).toBe("x 的平方 加 y 下标 0");
    expect(texToSpeech("x^3")).toBe("x 的立方");
    expect(texToSpeech("x^{n+1}")).toBe("x 的 n 加 1 次方");
  });

  it("分式读作“分母 分之 分子”", () => {
    expect(texToSpeech("\\frac{a+b}{2}")).toBe("2 分之 a 加 b");
    expect(texToSpeech("\\dfrac{1}{n}")).toBe("n 分之 1");
  });

  it("偏导分式按“f 对 x 的偏导”读", () => {
    expect(texToSpeech("\\frac{\\partial f}{\\partial x}")).toBe("f 对 x 的偏导");
  });

  it("根号带次数", () => {
    expect(texToSpeech("\\sqrt{x+1}")).toBe("根号 x 加 1");
    expect(texToSpeech("\\sqrt[3]{8}")).toBe("8 的 3 次方根");
  });

  it("积分和求和带上范围", () => {
    expect(texToSpeech("\\int_0^1 x\\,dx")).toBe("从 0 到 1 积分 x dx");
    expect(texToSpeech("\\sum_{i=1}^{n} i")).toBe("从 i 等于 1 到 n 求和 i");
  });

  it("极限读作“当 … 时，极限”", () => {
    expect(texToSpeech("\\lim_{x \\to 0} \\frac{\\sin x}{x}")).toBe(
      "当 x 趋于 0 时，极限 x 分之 sin x",
    );
  });

  it("考研题里的常见极限式", () => {
    expect(texToSpeech("\\lim_{x \\to 0} \\frac{\\sin x - x}{x^3}")).toBe(
      "当 x 趋于 0 时，极限 x 的立方 分之 sin x 减 x",
    );
    expect(texToSpeech("f'(x) = \\frac{1}{x}")).toBe("f 一撇 x 等于 x 分之 1");
  });

  it("希腊字母、比较符号和集合符号", () => {
    expect(texToSpeech("\\alpha \\le \\beta")).toBe("阿尔法 小于等于 贝塔");
    expect(texToSpeech("x \\in A \\cup B")).toBe("x 属于 A 并 B");
    expect(texToSpeech("A \\subseteq B")).toBe("A 包含于 B");
  });

  it("绝对值、环境矩阵和文字参数", () => {
    expect(texToSpeech("\\left| x \\right|")).toBe("x 的绝对值");
    expect(texToSpeech("\\begin{pmatrix} a \\\\ b \\end{pmatrix}")).toBe("矩阵");
    expect(texToSpeech("\\text{当 } x \\to 0")).toBe("当 x 趋于 0");
  });

  it("认不出的命令丢掉，不留反斜杠", () => {
    expect(texToSpeech("\\foo{x}")).toBe("x");
    expect(texToSpeech("\\,")).toBe("");
    expect(texToSpeech("\\displaystyle \\frac{1}{2}")).toBe("2 分之 1");
  });

  it("纯符号返回空串，方便调用方跳过", () => {
    expect(texToSpeech("\\\\")).toBe("；");
    expect(texToSpeech("")).toBe("");
  });
});
