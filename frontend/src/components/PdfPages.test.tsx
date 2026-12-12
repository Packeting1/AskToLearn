// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PdfPages } from "./PdfPages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pdfjs = vi.hoisted(() => ({
  getDocument: vi.fn(),
  tasks: [] as { cancel: ReturnType<typeof vi.fn> }[],
  cleanups: [] as number[],
  destroy: vi.fn(),
}));

vi.mock("../lib/pdf", async (original) => ({
  ...(await original<typeof import("../lib/pdf")>()),
  loadPdfjs: async () => ({
    getDocument: pdfjs.getDocument,
    TextLayer: class {
      async render() {}
      cancel() {}
    },
  }),
}));

function fakeDocument(pages: number) {
  return {
    numPages: pages,
    getPage: async (number: number) => ({
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
      render: () => {
        const task = { cancel: vi.fn(), promise: Promise.resolve() };
        pdfjs.tasks.push(task);
        return task;
      },
      streamTextContent: () => ({}),
      cleanup: () => pdfjs.cleanups.push(number),
    }),
  };
}

type Seen = { target: Element; isIntersecting: boolean; intersectionRect?: { height: number } };
type ObserverCallback = (entries: Seen[]) => void;
type Watch = { callback: ObserverCallback; elements: Element[] };
let intersection: Watch;
let viewing: Watch;
let resize: (width: number) => void;

let host: HTMLElement;
let root: Root;
const onError = vi.fn();
const scrollRoot = document.createElement("div");

/** 渲染是异步的：每隔一会儿在 act 里放行一次，直到断言成立。 */
async function settled(assertion: () => void) {
  for (let attempt = 0; ; attempt++) {
    try {
      return assertion();
    } catch (error) {
      if (attempt >= 50) throw error;
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    }
  }
}

function visible(...pages: number[]) {
  const all = [...host.querySelectorAll<HTMLElement>(".pdf-page")];
  act(() =>
    intersection.callback(
      all.map((target) => ({
        target,
        isIntersecting: pages.includes(Number(target.dataset.page)),
      })),
    ),
  );
}

function canvasOf(page: number) {
  return host.querySelector<HTMLCanvasElement>(`.pdf-page[data-page="${page}"] canvas`)!;
}

function viewed(heights: Record<number, number>) {
  const all = [...host.querySelectorAll<HTMLElement>(".pdf-page")];
  act(() =>
    viewing.callback(
      all.map((target) => {
        const height = heights[Number(target.dataset.page)] ?? 0;
        return { target, isIntersecting: height > 0, intersectionRect: { height } };
      }),
    ),
  );
}

async function open(pages: number, cropMode = false, onPage?: (page: number) => void, page?: number) {
  pdfjs.getDocument.mockReturnValue({
    promise: Promise.resolve(fakeDocument(pages)),
    destroy: pdfjs.destroy,
  });
  act(() =>
    root.render(
      <PdfPages
        file={new File(["%PDF"], "a.pdf")}
        scrollRef={{ current: scrollRoot }}
        cropMode={cropMode}
        onCrop={() => {}}
        onError={onError}
        onPage={onPage}
        jump={page ? { page } : undefined}
      />,
    ),
  );
  act(() => resize(600));
  await settled(() => expect(host.querySelectorAll(".pdf-page")).toHaveLength(pages));
  await settled(() => expect(intersection.elements).toHaveLength(pages));
}

it("占位尺寸就绪后定位到保存的 PDF 页", async () => {
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  try {
    await open(5, false, undefined, 4);
    expect(scroll.mock.contexts[0]).toBe(host.querySelector('.pdf-page[data-page="4"]'));
  } finally {
    scroll.mockRestore();
  }
});

beforeEach(() => {
  pdfjs.tasks.length = 0;
  pdfjs.cleanups.length = 0;
  pdfjs.destroy.mockReset().mockResolvedValue(undefined);
  onError.mockReset();

  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = (width) =>
          callback([{ contentRect: { width } } as ResizeObserverEntry], this as never);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      private readonly state: Watch;
      constructor(callback: ObserverCallback, options: IntersectionObserverInit) {
        // 预取用的观察者带 rootMargin，判断"正在看哪页"的没有。
        this.state = { callback, elements: [] };
        if (options.rootMargin) intersection = this.state;
        else viewing = this.state;
      }
      observe(element: Element) {
        this.state.elements.push(element);
      }
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);

  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PdfPages", () => {
  it("每一页都有占位，尺寸按版面宽度算好，进入可见区域之前一页都不画", async () => {
    await open(200);

    const first = host.querySelector<HTMLElement>(".pdf-page")!;
    expect([first.style.width, first.style.height]).toEqual(["600px", "800px"]);
    expect(pdfjs.tasks).toHaveLength(0);
    expect(canvasOf(1).width).toBe(300);
  });

  it("按页懒渲染：进入可见区域才画，滚出去就把 canvas 归零并取消渲染", async () => {
    await open(5);

    visible(2, 3);
    await settled(() => expect(pdfjs.tasks).toHaveLength(2));
    expect([canvasOf(2).width, canvasOf(2).height]).toEqual([600, 800]);
    expect(canvasOf(4).width).toBe(300);

    visible(3, 4);
    await settled(() => expect(canvasOf(2).width).toBe(0));
    expect(canvasOf(2).height).toBe(0);
    expect(pdfjs.tasks[0].cancel).toHaveBeenCalled();
    expect(pdfjs.cleanups).toContain(2);
    expect(canvasOf(3).width).toBe(600);
    await settled(() => expect(canvasOf(4).width).toBe(600));
  });

  it("同时只有可见的这几页占着 canvas", async () => {
    await open(100);

    for (let page = 1; page <= 100; page += 7) {
      visible(page, page + 1);
      await settled(() => expect(canvasOf(page).width).toBe(600));
    }

    const alive = [...host.querySelectorAll("canvas")].filter((c) => c.width > 300);
    expect(alive.length).toBeLessThanOrEqual(2);
  });

  it("打开时带上随应用打包的 CMap 和替代字体地址", async () => {
    await open(1);

    const [options] = pdfjs.getDocument.mock.calls[0] as [Record<string, unknown>];
    expect(options.cMapUrl).toMatch(/\/pdfjs\/cmaps\/$/);
    expect(options.standardFontDataUrl).toMatch(/\/pdfjs\/standard_fonts\/$/);
  });

  it("框选的遮罩只盖在已经画出来的页上", async () => {
    await open(3, true);
    expect(host.querySelector(".crop-overlay")).toBeNull();

    visible(2);
    await settled(() => expect(host.querySelectorAll(".crop-overlay")).toHaveLength(1));
    expect(host.querySelector('.pdf-page[data-page="2"] .crop-overlay')).not.toBeNull();
  });

  it("报告露出面积最大的那一页，页码没变就不再回调", async () => {
    const onPage = vi.fn();
    await open(5, false, onPage);
    await settled(() => expect(viewing.elements).toHaveLength(5));

    viewed({ 1: 100, 2: 500 });
    expect(onPage.mock.calls).toEqual([[2]]);
    viewed({ 1: 80, 2: 520 });
    viewed({ 2: 300, 3: 300 });
    expect(onPage.mock.calls).toEqual([[2]]);
    viewed({ 2: 100, 3: 500 });
    expect(onPage.mock.calls).toEqual([[2], [3]]);
  });

  it("关掉时销毁文档", async () => {
    await open(2);
    act(() => root.unmount());
    expect(pdfjs.destroy).toHaveBeenCalled();
    root = createRoot(host);
  });

  it("打不开时把原因交给调用方", async () => {
    pdfjs.getDocument.mockReturnValue({
      promise: Promise.reject(new Error("坏文件")),
      destroy: pdfjs.destroy,
    });
    act(() =>
      root.render(
        <PdfPages
          file={new File(["x"], "a.pdf")}
          scrollRef={{ current: scrollRoot }}
          cropMode={false}
          onCrop={() => {}}
          onError={onError}
        />,
      ),
    );
    await settled(() => expect(onError).toHaveBeenCalledWith("坏文件"));
  });

  it("失败后可以重试，重试会重新创建文档并清掉父层提示", async () => {
    const onRetry = vi.fn();
    pdfjs.getDocument.mockReset();
    pdfjs.getDocument
      .mockReturnValueOnce({
        promise: Promise.reject(new Error("坏文件")),
        destroy: pdfjs.destroy,
      })
      .mockReturnValueOnce({
        promise: Promise.resolve(fakeDocument(1)),
        destroy: pdfjs.destroy,
      });
    act(() =>
      root.render(
        <PdfPages
          file={new File(["x"], "a.pdf")}
          scrollRef={{ current: scrollRoot }}
          cropMode={false}
          onCrop={() => {}}
          onError={onError}
          onRetry={onRetry}
        />,
      ),
    );
    act(() => resize(600));
    await settled(() => expect(onError).toHaveBeenCalledWith("坏文件"));
    expect(host.querySelector(".pdf-page")).toBeNull();

    const retry = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (element) => element.textContent?.replace(/\s/g, "") === "重试",
    );
    act(() => retry?.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
    await settled(() => expect(host.querySelectorAll(".pdf-page")).toHaveLength(1));
    expect(pdfjs.getDocument).toHaveBeenCalledTimes(2);
  });
});
