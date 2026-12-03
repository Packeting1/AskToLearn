import { describe, expect, it } from "vitest";

import { viewportMetrics } from "./viewport";

describe("viewportMetrics", () => {
  it("可见视口和布局视口一样高：没有键盘，铺满整屏", () => {
    expect(viewportMetrics({ height: 800, offsetTop: 0 }, 800)).toEqual({
      top: 0,
      height: 800,
      keyboard: false,
      assist: 0,
    });
  });

  it("键盘占掉一大块：外壳留在顶部，一直铺到键盘上沿，不跟着可见区往下挪", () => {
    // 键盘开着时 iOS 会把可见区往上挪 120，跟着挪会在屏幕上方推出一片空白。
    expect(viewportMetrics({ height: 480, offsetTop: 120 }, 800)).toEqual({
      top: 0,
      height: 600,
      keyboard: true,
      assist: 0,
    });
  });

  it("偏移大到超过布局高度时按布局高度封顶", () => {
    const metrics = viewportMetrics({ height: 480, offsetTop: 400 }, 800);
    expect(metrics.height).toBe(800);
    expect(metrics.top).toBe(0);
  });

  it("iPadOS 的手写工具栏：只少底部几十像素，外壳不缩短，只让底部控件让开", () => {
    // 工具栏浮在页面底部，可见视口少了 52 像素，页面本身没有被压扁。
    expect(viewportMetrics({ height: 748, offsetTop: 0 }, 800)).toEqual({
      top: 0,
      height: 800,
      keyboard: false,
      assist: 52,
    });
  });

  it("手写工具栏同时把可见视口往上挪：界面不跟着往上顶，还是铺满整屏", () => {
    const metrics = viewportMetrics({ height: 748, offsetTop: 40 }, 800);
    expect(metrics.top).toBe(0);
    expect(metrics.height).toBe(800);
    expect(metrics.keyboard).toBe(false);
    expect(metrics.assist).toBe(52);
  });

  it("硬件键盘的候选条也一样：几十像素不算键盘", () => {
    const metrics = viewportMetrics({ height: 756, offsetTop: 0 }, 800);
    expect(metrics.keyboard).toBe(false);
    expect(metrics.assist).toBe(44);
    expect(metrics.height).toBe(800);
  });

  it("旋转、改窗口大小：两个视口一样高时按布局视口铺满", () => {
    expect(viewportMetrics({ height: 1024, offsetTop: 0 }, 1024)).toEqual({
      top: 0,
      height: 1024,
      keyboard: false,
      assist: 0,
    });
    // 从竖屏转横屏的过程中可见视口可能先变、布局视口后变：不能因此缩掉一截。
    expect(viewportMetrics({ height: 1024, offsetTop: 0 }, 1000)).toEqual({
      top: 0,
      height: 1000,
      keyboard: false,
      assist: 0,
    });
  });

  it("偏移出现负值（橡皮筋回弹）时按 0 算", () => {
    expect(viewportMetrics({ height: 800, offsetTop: -12 }, 800).top).toBe(0);
  });

  it("键盘和辅助条一起判断时键盘优先：外壳还是要缩到键盘上面", () => {
    const metrics = viewportMetrics({ height: 460, offsetTop: 0 }, 800);
    expect(metrics.keyboard).toBe(true);
    expect(metrics.assist).toBe(0);
    expect(metrics.height).toBe(460);
  });
});
