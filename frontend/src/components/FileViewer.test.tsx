// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationSummary } from "../lib/history";
import { FileViewer } from "./FileViewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  convertToHtml: vi.fn(),
  cropImage: vi.fn(),
}));

vi.mock("mammoth", () => ({ convertToHtml: mocks.convertToHtml }));
vi.mock("../lib/fileViewer", async (original) => ({
  ...(await original<typeof import("../lib/fileViewer")>()),
  cropImage: mocks.cropImage,
}));
vi.mock("./PdfPages", () => ({
  PdfPages: (props: {
    onCrop: (file: File | undefined) => void;
    onError: (message: string) => void;
  }) => (
    <div className="pdf-stub">
      <button className="pdf-crop" onClick={() => props.onCrop(new File(["x"], "块.png"))} />
      <button className="pdf-crop-fail" onClick={() => props.onCrop(undefined)} />
      <button className="pdf-fail" onClick={() => props.onError("坏文件")} />
    </div>
  ),
}));
vi.mock("./CropOverlay", () => ({
  CropOverlay: ({ onCrop }: { onCrop: (rect: object) => void }) => (
    <button className="crop-stub" onClick={() => onCrop({ x: 1, y: 2, width: 30, height: 40 })} />
  ),
}));

const handlers = {
  onOpenChild: vi.fn(),
  onQuoteText: vi.fn(),
  onQuoteImage: vi.fn(),
  onClose: vi.fn(),
};

let host: HTMLElement;
let root: Root;
const created: string[] = [];
const revoked: string[] = [];

function render(file: File, sessions: ConversationSummary[] = []) {
  act(() => root.render(<FileViewer file={file} sessions={sessions} {...handlers} />));
}

function click(selector: string) {
  const element = host.querySelector(selector);
  if (!element) throw new Error(`找不到 ${selector}`);
  act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

function buttonByText(text: string) {
  return [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
}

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

beforeEach(() => {
  Object.values(handlers).forEach((handler) => handler.mockReset());
  mocks.convertToHtml.mockReset();
  mocks.cropImage.mockReset();
  created.length = 0;
  revoked.length = 0;
  URL.createObjectURL = () => {
    const url = `blob:test/${created.length}`;
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => void revoked.push(url);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.getSelection()?.removeAllRanges();
});

describe("FileViewer 图片", () => {
  it("用 object URL 显示图片，关闭时释放", () => {
    render(new File(["x"], "板书.png", { type: "image/png" }));

    expect(host.querySelector("img")?.getAttribute("src")).toBe(created[0]);
    expect(revoked).toEqual([]);

    act(() => root.unmount());
    expect(revoked).toEqual([created[0]]);
    root = createRoot(host);
  });

  it("换一张图时旧的 URL 被释放", () => {
    render(new File(["a"], "a.png"));
    render(new File(["b"], "b.png"));

    expect(revoked).toEqual([created[0]]);
    expect(host.querySelector("img")?.getAttribute("src")).toBe(created[1]);
  });

  it("图片打不开时给出提示", () => {
    render(new File(["x"], "坏.png"));
    act(() => host.querySelector("img")?.dispatchEvent(new Event("error")));
    expect(host.textContent).toContain("打不开这张图片");
  });

  it("图片加载后可以放大、复位，手势层只在图片上接管指针", () => {
    render(new File(["x"], "板书.png"));
    const image = host.querySelector("img")!;
    const stage = host.querySelector<HTMLElement>(".reader-image")!;
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        left: 0,
        top: 0,
        width: 300,
        height: 200,
        right: 300,
        bottom: 200,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    });
    act(() => image.dispatchEvent(new Event("load")));
    expect(host.querySelector(".reader-image-gesture")).not.toBeNull();

    const zoomIn = host.querySelector<HTMLButtonElement>('[aria-label="放大图片"]');
    act(() => zoomIn?.click());
    expect(image.style.transform).toBe("translate3d(0px, 0px, 0) scale(2)");

    const reset = host.querySelector<HTMLButtonElement>('[aria-label="重置图片缩放"]');
    act(() => reset?.click());
    expect(image.style.transform).toBe("translate3d(0px, 0px, 0) scale(1)");
  });

  it("放大后单指拖动平移，跟着手指且夹在边界内", () => {
    render(new File(["x"], "板书.png"));
    const image = host.querySelector("img")!;
    const stage = host.querySelector<HTMLElement>(".reader-image")!;
    const rect = {
      left: 0,
      top: 0,
      width: 300,
      height: 200,
      right: 300,
      bottom: 200,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
    Object.defineProperty(stage, "getBoundingClientRect", { configurable: true, value: () => rect });
    act(() => image.dispatchEvent(new Event("load")));
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="放大图片"]')?.click());

    const layer = host.querySelector<HTMLElement>(".reader-image-gesture")!;
    Object.defineProperty(layer, "getBoundingClientRect", { configurable: true, value: () => rect });
    const pointer = (type: string, x: number, y: number) =>
      act(() =>
        void layer.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 1,
            pointerType: "touch",
            clientX: x,
            clientY: y,
            buttons: 1,
            bubbles: true,
          }),
        ),
      );

    pointer("pointerdown", 150, 100);
    pointer("pointermove", 180, 120);
    pointer("pointerup", 180, 120);
    expect(image.style.transform).toBe("translate3d(30px, 20px, 0) scale(2)");

    pointer("pointerdown", 150, 100);
    pointer("pointermove", 5000, 5000);
    pointer("pointerup", 5000, 5000);
    expect(image.style.transform).toBe("translate3d(150px, 100px, 0) scale(2)");
  });

  it("进入框选时退出缩放，框选的坐标仍相对原图", () => {
    render(new File(["x"], "板书.png"));
    const image = host.querySelector("img")!;
    Object.defineProperty(host.querySelector<HTMLElement>(".reader-image")!, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        left: 0,
        top: 0,
        width: 300,
        height: 200,
        right: 300,
        bottom: 200,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    });
    act(() => image.dispatchEvent(new Event("load")));
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="放大图片"]')?.click());
    expect(image.style.transform).toContain("scale(2)");

    act(() => buttonByText("框选")?.click());
    expect(image.style.transform).toBe("translate3d(0px, 0px, 0) scale(1)");
    expect(host.querySelector(".reader-image-gesture")).toBeNull();
    expect(host.querySelector(".crop-stub")).not.toBeNull();
  });

  it("框选：裁出来的图交给调用方，并退出框选", async () => {
    const cropped = new File(["c"], "文件选区.png");
    mocks.cropImage.mockResolvedValue(cropped);
    render(new File(["x"], "板书.png"));

    act(() => buttonByText("框选")?.click());
    click(".crop-stub");

    await settled(() => expect(handlers.onQuoteImage).toHaveBeenCalledWith(cropped));
    expect(mocks.cropImage).toHaveBeenCalledWith(expect.any(HTMLImageElement), {
      x: 1,
      y: 2,
      width: 30,
      height: 40,
    });
    expect(host.querySelector(".crop-stub")).toBeNull();
  });

  it("裁不出来时提示，不开子会话", async () => {
    mocks.cropImage.mockResolvedValue(undefined);
    render(new File(["x"], "板书.png"));

    act(() => buttonByText("框选")?.click());
    click(".crop-stub");

    await settled(() => expect(host.textContent).toContain("这块裁不出来"));
    expect(handlers.onQuoteImage).not.toHaveBeenCalled();
  });
});

describe("FileViewer PDF", () => {
  it("框选的结果交给调用方；裁不出来时提示", () => {
    render(new File(["%PDF"], "真题.pdf"));

    click(".pdf-crop");
    expect(handlers.onQuoteImage).toHaveBeenCalledOnce();

    click(".pdf-crop-fail");
    expect(host.textContent).toContain("这块裁不出来");
    expect(handlers.onQuoteImage).toHaveBeenCalledOnce();
  });

  it("打不开时带上原因", () => {
    render(new File(["%PDF"], "真题.pdf"));
    click(".pdf-fail");
    expect(host.textContent).toContain("打不开这个 PDF：坏文件");
  });
});

describe("FileViewer Word 和其他文件", () => {
  it("Word 转成只读 HTML，危险的链接被去掉", async () => {
    mocks.convertToHtml.mockResolvedValue({
      value: '<p>真题<a href="javascript:alert(1)">坏</a><a href="https://a.cn">好</a></p>',
    });
    render(new File(["x"], "笔记.docx"));

    await settled(() => expect(host.querySelector(".reader-word")).not.toBeNull());
    const links = [...host.querySelectorAll(".reader-word a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([null, "https://a.cn"]);
  });

  it("Word 打不开时显示原因", async () => {
    mocks.convertToHtml.mockRejectedValue(new Error("不是有效的 docx"));
    render(new File(["x"], "坏.docx"));
    await settled(() => expect(host.textContent).toContain("不是有效的 docx"));
  });

  it("旧版 .doc 和不认识的类型给出说明", () => {
    render(new File(["x"], "旧.doc"));
    expect(host.textContent).toContain("另存为 .docx");
    expect(mocks.convertToHtml).not.toHaveBeenCalled();

    render(new File(["x"], "说明.txt"));
    expect(host.textContent).toContain("这种文件还打不开");
  });

  it("Word 和其他文件没有框选按钮", () => {
    render(new File(["x"], "旧.doc"));
    expect(buttonByText("框选")).toBeUndefined();
  });
});

describe("FileViewer 标题栏和选区", () => {
  it("关闭按钮；从这份文件开出来的子会话列在标题栏里", () => {
    const session = { id: "s1", turns: 2 } as ConversationSummary;
    render(new File(["x"], "说明.txt"), [session]);

    act(() => buttonByText("顺便一提 · 2")?.click());
    expect(handlers.onOpenChild).toHaveBeenCalledWith("s1");

    click('[aria-label="关闭文件"]');
    expect(handlers.onClose).toHaveBeenCalledOnce();
  });

  it("选中 Word 里的文字后出现操作条，点子会话把原文交出去", async () => {
    mocks.convertToHtml.mockResolvedValue({ value: "<p id='p'>罗尔定理的条件</p>" });
    render(new File(["x"], "笔记.docx"));
    await settled(() => expect(host.querySelector("#p")).not.toBeNull());

    const range = document.createRange();
    range.selectNodeContents(host.querySelector("#p")!);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));

    await settled(() => expect(host.querySelector(".selection-toolbar")).not.toBeNull());
    expect(host.querySelector(".selection-toolbar")?.textContent).toContain("复制");
    act(() => buttonByText("子会话")?.click());

    expect(handlers.onQuoteText).toHaveBeenCalledWith("罗尔定理的条件");
    expect(host.querySelector(".selection-toolbar")).toBeNull();
  });
});
