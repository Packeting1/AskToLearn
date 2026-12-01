import { describe, expect, it } from "vitest";

import { parseOutline } from "./mindmap";

const shape = (node: ReturnType<typeof parseOutline>): unknown =>
  node && [node.text, ...node.children.map(shape)];

describe("parseOutline", () => {
  it("两个空格一级，按层级建树", () => {
    const outline = "极限\n  定义\n    ε-δ\n  性质\n    保号性\n    夹逼";
    expect(shape(parseOutline(outline))).toEqual([
      "极限",
      ["定义", ["ε-δ"]],
      ["性质", ["保号性"], ["夹逼"]],
    ]);
  });

  it("容忍 - 前缀、tab、全角空格、CRLF 和空行", () => {
    const outline = "- 根\r\n\r\n\t- 甲\r\n\u3000\u3000* 乙\r\n  • 丙\r\n";
    expect(shape(parseOutline(outline))).toEqual(["根", ["甲", ["乙"]], ["丙"]]);
  });

  it("缩进跳级时挂到最近的上一级下", () => {
    expect(shape(parseOutline("根\n      深\n  浅"))).toEqual(["根", ["深"], ["浅"]]);
  });

  it("没有根、多个根、只有根都算无效", () => {
    expect(parseOutline("")).toBeUndefined();
    expect(parseOutline("  \n \n")).toBeUndefined();
    expect(parseOutline("根")).toBeUndefined();
    expect(parseOutline("甲\n  子\n乙")).toBeUndefined();
  });

  it("缩进的第一行当作根", () => {
    expect(shape(parseOutline("    根\n  子"))).toEqual(["根", ["子"]]);
  });
});
