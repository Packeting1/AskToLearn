import { describe, expect, it } from "vitest";

import { askContext, clampOffset } from "./quickChat";

const bounds = { left: 0, top: 0, right: 1000, bottom: 800 };
const base = { left: 560, top: 100, right: 1000, bottom: 780 };

describe("clampOffset", () => {
  it("在可见区里的偏移原样保留", () => {
    expect(clampOffset(base, { x: -200, y: 10 }, bounds)).toEqual({ x: -200, y: 10 });
  });

  it("不能拖出四条边", () => {
    expect(clampOffset(base, { x: 300, y: 300 }, bounds)).toEqual({ x: 0, y: 20 });
    expect(clampOffset(base, { x: -900, y: -900 }, bounds)).toEqual({ x: -560, y: -100 });
  });

  it("软键盘收起了可见区：旧偏移被拉回来", () => {
    const shorter = { ...bounds, bottom: 400 };
    const raised = { ...base, top: 0, bottom: 380 };
    expect(clampOffset(raised, { x: 0, y: 200 }, shorter)).toEqual({ x: 0, y: 20 });
  });

  it("浮窗比可见区还大时贴着左上", () => {
    const tiny = { left: 0, top: 0, right: 300, bottom: 300 };
    expect(clampOffset({ left: 20, top: 20, right: 440, bottom: 680 }, { x: 50, y: 50 }, tiny)).toEqual({
      x: -20,
      y: -20,
    });
  });
});

describe("askContext", () => {
  it("去掉开场和结尾的请求，留下题目材料", () => {
    const prompt = ["这道题我做错了。", "题干", "A. 1\nB. 2", "我的作答：A", "请讲讲错在哪。"].join("\n\n");
    expect(askContext(prompt)).toBe("题干\n\nA. 1\nB. 2\n\n我的作答：A");
  });

  it("自由提问和引用没有可折叠的材料", () => {
    expect(askContext("讲讲泰勒公式")).toBeUndefined();
    expect(askContext("> 引用\n\n解释一下")).toBeUndefined();
  });
});
