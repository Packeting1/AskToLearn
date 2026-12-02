// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";

import { requestPrint } from "./print";

function fakeWindow(print: () => void) {
  const target = new EventTarget();
  return Object.assign(target, { print }) as unknown as Window;
}

describe("requestPrint", () => {
  it("beforeprint 触发了才算打印对话框弹出来", async () => {
    const win = fakeWindow(() => win.dispatchEvent(new Event("beforeprint")));
    expect(await requestPrint(win, 50)).toBe(true);
  });

  it("window.print() 静默无事发生（WKWebView）时按不支持处理", async () => {
    expect(await requestPrint(fakeWindow(vi.fn()), 20)).toBe(false);
  });

  it("window.print() 抛错也按不支持处理", async () => {
    const win = fakeWindow(() => {
      throw new Error("no print");
    });
    expect(await requestPrint(win, 20)).toBe(false);
  });
});
