import { describe, expect, it } from "vitest";

import { viewportMetrics } from "./viewport";

describe("viewportMetrics", () => {
  it("可见视口和布局视口一样高：没有键盘", () => {
    expect(viewportMetrics({ height: 800, offsetTop: 0 }, 800)).toEqual({
      top: 0,
      height: 800,
      keyboard: false,
    });
  });

  it("键盘占掉一大块：标记键盘，并带上被顶起的偏移", () => {
    expect(viewportMetrics({ height: 480, offsetTop: 120 }, 800)).toEqual({
      top: 120,
      height: 480,
      keyboard: true,
    });
  });

  it("地址栏、手势条这种几十像素的变化不算键盘", () => {
    expect(viewportMetrics({ height: 760, offsetTop: 0 }, 800).keyboard).toBe(false);
  });

  it("偏移出现负值（橡皮筋回弹）时按 0 算", () => {
    expect(viewportMetrics({ height: 800, offsetTop: -12 }, 800).top).toBe(0);
  });
});
