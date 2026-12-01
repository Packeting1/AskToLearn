// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";

import { canvasRatio, fitScale, pdfDataUrls } from "./pdf";

describe("fitScale", () => {
  it("按可用宽度铺满，小页最多放大到 1.6 倍，宽页也不缩到看不清", () => {
    expect(fitScale(600, 900)).toBe(1.5);
    expect(fitScale(300, 900)).toBe(1.6);
    expect(fitScale(5000, 500)).toBe(0.2);
  });
});

describe("canvasRatio", () => {
  it("跟着屏幕密度走，但最多 2 倍", () => {
    expect(canvasRatio(800, 1100, 1)).toBe(1);
    expect(canvasRatio(800, 1100, 2)).toBe(2);
    expect(canvasRatio(800, 1100, 3)).toBe(2);
  });

  it("超大的页按总像素封顶，不让 canvas 超出 iOS 的上限", () => {
    const ratio = canvasRatio(4000, 6000, 2);
    expect(ratio).toBeLessThan(1);
    expect(4000 * ratio * 6000 * ratio).toBeLessThanOrEqual(8_000_000);
  });
});

describe("pdfDataUrls", () => {
  it("CMap 和替代字体是页面同源的绝对地址、带结尾斜杠", () => {
    vi.spyOn(document, "baseURI", "get").mockReturnValue("http://localhost:1420/some/page");
    expect(pdfDataUrls()).toEqual({
      cMapUrl: "http://localhost:1420/pdfjs/cmaps/",
      standardFontDataUrl: "http://localhost:1420/pdfjs/standard_fonts/",
    });
  });
});
