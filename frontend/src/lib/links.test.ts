// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));

import { openLinksExternally } from "./links";

/** 点一个链接，返回链接自己的点击处理之后，事件有没有被拦下。 */
function click(href: string, viaChild = false): boolean {
  const anchor = document.createElement("a");
  anchor.href = href;
  const child = document.createElement("span");
  anchor.append(child);
  document.body.append(anchor);

  // 排在被测监听之后：记下结果，再拦掉，免得 happy-dom 真的去打开链接。
  let prevented = false;
  const observe = (event: Event) => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener("click", observe);
  (viaChild ? child : anchor).dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  document.removeEventListener("click", observe);
  return prevented;
}

describe("openLinksExternally", () => {
  let stop = () => {};

  beforeEach(() => openUrl.mockClear());
  afterEach(() => {
    stop();
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    document.body.replaceChildren();
  });

  it("桌面应用里，http(s) 链接交给系统浏览器", () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    stop = openLinksExternally();

    expect(click("https://example.com/a?b=1", true)).toBe(true);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/a?b=1");
  });

  it("不是 http(s) 的链接不管", () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    stop = openLinksExternally();

    expect(click("mailto:someone@example.com")).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("浏览器里不拦截，保持新标签页打开", () => {
    stop = openLinksExternally();

    expect(click("https://example.com/")).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("取消监听后不再拦截", () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    openLinksExternally()();

    expect(click("https://example.com/")).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
  });
});
