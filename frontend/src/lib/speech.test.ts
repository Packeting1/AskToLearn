import { describe, expect, it } from "vitest";

import { toSpeakable } from "./speech";

describe("toSpeakable", () => {
  it("去掉标题、加粗、列表和链接的标记", () => {
    const text = toSpeakable("## 步骤\n\n- **先**求导\n1. 再[看这里](https://x.com)代入");
    expect(text).toBe("步骤\n先求导\n再看这里代入");
  });

  it("用提示代替代码块，包括没写完的代码块", () => {
    expect(toSpeakable("看代码：\n```python\nprint(1)\n```\n结束")).toContain("此处省略代码");
    expect(toSpeakable("看代码：\n```python\nprint(1)")).not.toContain("print");
  });

  it("把公式转成中文来念，不再跳过", () => {
    const text = toSpeakable("设 $x^2$ 与 \\(y\\)：\n\n$$\n\\int_0^1 x\\,dx\n$$\n\n\\[ a=b \\]\n完");
    expect(text).toContain("设 x 的平方 与 y");
    expect(text).toContain("从 0 到 1 积分 x dx");
    expect(text).toContain("a 等于 b");
    expect(text).not.toContain("\\int");
    expect(text).not.toContain("a=b");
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

