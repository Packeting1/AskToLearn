// @vitest-environment happy-dom
import type { PDFPageProxy } from "pdfjs-dist";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cropPdfPage, fileKind, pdfCropZoom, stripUnsafeLinks } from "./fileViewer";

describe("fileKind", () => {
  it("按扩展名认出 PDF、Word 和图片", () => {
    expect(fileKind("真题.pdf")).toBe("pdf");
    expect(fileKind("英语真题.PDF")).toBe("pdf");
    expect(fileKind("笔记.docx")).toBe("word");
    expect(fileKind("旧笔记.doc")).toBe("word");
    expect(fileKind("板书.png")).toBe("image");
    expect(fileKind("照片.JPEG")).toBe("image");
    expect(fileKind("说明.txt")).toBe("other");
    expect(fileKind("旧文档.rtf")).toBe("other");
    expect(fileKind("没有扩展名")).toBe("other");
  });
});

describe("stripUnsafeLinks", () => {
  it("只留 http(s)、mailto 和页内链接", () => {
    const html =
      '<p><a href="https://a.cn/x?y=1&amp;z=2">好</a><a href="javascript:alert(1)">坏</a>' +
      '<a href=" javascript:alert(2)">坏</a><a href="#note1">页内</a><a href="MAILTO:a@b.cn">邮件</a></p>';

    expect(stripUnsafeLinks(html)).toBe(
      '<p><a href="https://a.cn/x?y=1&amp;z=2">好</a><a>坏</a><a>坏</a>' +
        '<a href="#note1">页内</a><a href="MAILTO:a@b.cn">邮件</a></p>',
    );
  });
});

describe("pdfCropZoom", () => {
  it("小块放大到 3 倍", () => {
    expect(pdfCropZoom({ x: 0, y: 0, width: 200, height: 100 })).toBe(3);
  });

  it("大块按长边 1200 像素封顶，不会放得更大", () => {
    expect(pdfCropZoom({ x: 0, y: 0, width: 600, height: 800 })).toBe(1.5);
    expect(pdfCropZoom({ x: 0, y: 0, width: 1200, height: 100 })).toBe(1);
  });
});

describe("cropPdfPage", () => {
  afterEach(() => vi.restoreAllMocks());

  function fakePage(render: () => Promise<void>) {
    const getViewport = vi.fn((params: object) => params);
    const renderPage = vi.fn(() => ({ promise: render() }));
    return { page: { getViewport, render: renderPage } as unknown as PDFPageProxy, getViewport, renderPage };
  }

  function stubCanvas() {
    const context = {};
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
      callback(new Blob(["png"], { type: "image/png" })),
    );
    return context;
  }

  it("重新渲染框选的那一块：放大、平移到框的左上角、canvas 只有框那么大", async () => {
    const context = stubCanvas();
    const { page, getViewport, renderPage } = fakePage(async () => undefined);

    const file = await cropPdfPage(page, 1.5, { x: 40, y: 20, width: 200, height: 100 });

    expect(getViewport).toHaveBeenCalledWith({ scale: 4.5, offsetX: -120, offsetY: -60 });
    const [params] = renderPage.mock.calls[0] as unknown as [
      { canvas: HTMLCanvasElement; canvasContext: unknown },
    ];
    expect(params.canvasContext).toBe(context);
    expect([params.canvas.width, params.canvas.height]).toEqual([600, 300]);
    expect(file?.type).toBe("image/png");
    expect(file?.name).toBe("文件选区.png");
  });

  it("渲染失败（比如页已被销毁）时返回 undefined", async () => {
    stubCanvas();
    const { page } = fakePage(() => Promise.reject(new Error("destroyed")));
    expect(await cropPdfPage(page, 1, { x: 0, y: 0, width: 50, height: 50 })).toBeUndefined();
  });
});
