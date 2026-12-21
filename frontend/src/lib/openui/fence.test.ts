import { describe, expect, it } from "vitest";

import { GENERATIVE_LANGUAGES, stripGenerativeUi } from "./fence";

describe("stripGenerativeUi", () => {
  it("去掉 openui 围栏，保留前后的文字", () => {
    const text = "先看图：\n\n```openui\nroot = Stack([a])\na = TextContent(\"x\")\n```\n\n注意 a 的取值。";
    expect(stripGenerativeUi(text)).toBe("先看图：\n\n注意 a 的取值。");
  });

  it("没写完的围栏连同后面的内容一起去掉", () => {
    expect(stripGenerativeUi("讲解\n```openui\nroot = Stack([")).toBe("讲解");
  });

  it("别的代码块和不含围栏的文字原样保留", () => {
    const text = "```python\nprint(1)\n```\n\n没有界面";
    expect(stripGenerativeUi(text)).toBe(text);
  });

  it("两个围栏之间的文字不受影响", () => {
    const text = "```openui\nroot = A\n```\n中间\n```openui-lang\nroot = B\n```";
    expect(stripGenerativeUi(text)).toBe("中间");
  });

  it("认 openui 和 openui-lang 两种写法", () => {
    expect([...GENERATIVE_LANGUAGES]).toEqual(["openui", "openui-lang"]);
  });
});
