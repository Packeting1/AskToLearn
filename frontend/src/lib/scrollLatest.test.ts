import { afterEach, describe, expect, it, vi } from "vitest";

import {
  LATEST_THRESHOLD_PX,
  distanceFromBottom,
  latestAriaLabel,
  latestLabel,
  newMessagesSince,
  prefersReducedMotion,
  scrollBehavior,
  shouldShowLatest,
  textGrew,
} from "./scrollLatest";

const box = (scrollHeight: number, scrollTop: number, clientHeight: number) => ({
  scrollHeight,
  scrollTop,
  clientHeight,
});

afterEach(() => vi.unstubAllGlobals());

describe("distanceFromBottom", () => {
  it("量的是滚动区底部到视口底部的距离", () => {
    expect(distanceFromBottom(box(2000, 400, 800))).toBe(800);
    expect(distanceFromBottom(box(2000, 1200, 800))).toBe(0);
  });

  it("内容比视口短、或者已经滚过头时是 0，不会变成负数", () => {
    expect(distanceFromBottom(box(500, 0, 800))).toBe(0);
    expect(distanceFromBottom(box(2000, 1400, 800))).toBe(0);
  });
});

describe("shouldShowLatest", () => {
  it("刚好等于阈值时还不算离开底部", () => {
    expect(shouldShowLatest(LATEST_THRESHOLD_PX)).toBe(false);
    expect(shouldShowLatest(LATEST_THRESHOLD_PX + 1)).toBe(true);
  });

  it("输入区高度也算在阈值里：底部那块空白不算离开底部", () => {
    expect(shouldShowLatest(200, 100)).toBe(false);
    expect(shouldShowLatest(221, 100)).toBe(true);
  });

  it("内容没溢出、欢迎页时距离是 0，不显示", () => {
    expect(shouldShowLatest(0, 96)).toBe(false);
  });

  it("传进来的负数按 0 处理", () => {
    expect(shouldShowLatest(10, -50)).toBe(false);
    expect(shouldShowLatest(-5, 96)).toBe(false);
  });
});

describe("latestLabel / latestAriaLabel", () => {
  it("有新消息时报条数，没有就只写回到最新", () => {
    expect(latestLabel(3)).toBe("3 条新消息");
    expect(latestLabel(0)).toBe("回到最新");
    expect(latestLabel(-1)).toBe("回到最新");
  });

  it("读屏说明带上条数或新内容", () => {
    expect(latestAriaLabel(2, false)).toBe("回到最新，有 2 条新消息");
    expect(latestAriaLabel(0, true)).toBe("回到最新，有新内容");
    expect(latestAriaLabel(0, false)).toBe("回到最新");
  });
});

describe("newMessagesSince", () => {
  it("数锚点之后的新消息", () => {
    expect(newMessagesSince(["u0", "a0", "u1", "a1"], "a0")).toBe(2);
    expect(newMessagesSince(["u0", "a0"], "a0")).toBe(0);
  });

  it("没有锚点时把现有的都算新消息；空列表是 0", () => {
    expect(newMessagesSince(["u0", "a0"], null)).toBe(2);
    expect(newMessagesSince([], null)).toBe(0);
  });

  it("锚点不见了（换会话、消息被删）就不报条数，免得报一个假的数字", () => {
    expect(newMessagesSince(["x0", "x1"], "a0")).toBe(0);
  });
});

describe("textGrew", () => {
  it("比离开时长才算有新内容，一样长不算", () => {
    expect(textGrew(120, 100)).toBe(true);
    expect(textGrew(100, 100)).toBe(false);
  });
});

describe("scrollBehavior / prefersReducedMotion", () => {
  it("默认平滑滚动，减弱动态效果时立刻跳", () => {
    expect(scrollBehavior(false)).toBe("smooth");
    expect(scrollBehavior(true)).toBe("auto");
  });

  it("读得到系统的减弱动态效果设置", () => {
    const matchMedia = vi.fn((query: string) => ({ matches: query.includes("prefers-reduced-motion") }));
    vi.stubGlobal("window", { matchMedia });
    expect(prefersReducedMotion()).toBe(true);
  });

  it("没有 matchMedia 的环境按没开处理", () => {
    vi.stubGlobal("window", undefined as unknown as Window);
    expect(prefersReducedMotion()).toBe(false);
  });
});
