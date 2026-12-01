import { describe, expect, it } from "vitest";

import { scaleFromBodySize } from "./dynamicType";

describe("scaleFromBodySize", () => {
  it("默认的 17pt 是 1 倍", () => {
    expect(scaleFromBodySize(17)).toBe(1);
  });

  it("按字号等比放大缩小", () => {
    expect(scaleFromBodySize(23)).toBe(1.35);
    expect(scaleFromBodySize(15)).toBe(0.88);
  });

  it("无障碍超大字号封顶，免得布局撑破", () => {
    expect(scaleFromBodySize(53)).toBe(1.6);
    expect(scaleFromBodySize(8)).toBe(0.85);
  });

  it("量不出来时按 1 倍", () => {
    expect(scaleFromBodySize(Number.NaN)).toBe(1);
    expect(scaleFromBodySize(0)).toBe(1);
  });
});
