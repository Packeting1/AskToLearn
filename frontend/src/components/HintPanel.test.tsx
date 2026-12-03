// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HintPanel } from "./HintPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector);
const panel = () => host.querySelector<HTMLElement>(".hint-panel");
const trigger = () => button(".hint-trigger");

describe("HintPanel", () => {
  it("默认只有提示按钮；点开先请求第一级，等待时显示想一想", async () => {
    let resolve: (value: string | null) => void = () => {};
    const request = vi.fn(
      () =>
        new Promise<string | null>((done) => {
          resolve = done;
        }),
    );
    act(() => root.render(<HintPanel request={request} />));

    expect(trigger()).not.toBeNull();
    expect(panel()).toBeNull();
    expect(request).not.toHaveBeenCalled();

    act(() => trigger()?.click());
    expect(request).toHaveBeenLastCalledWith(1);
    expect(panel()?.textContent).toContain("想一想");
    expect(panel()?.getAttribute("role")).toBe("status");
    expect(panel()?.getAttribute("aria-live")).toBe("polite");

    await act(async () => resolve("先把已知条件写下来。"));
    expect(panel()?.textContent).toContain("先把已知条件写下来");
    expect(button(".hint-more")).not.toBeNull();
  });

  it("逐级请求到第三级后不再显示再具体一点；收起后重新从第一级开始", async () => {
    const request = vi.fn(async (level: 1 | 2 | 3) => `第 ${level} 级提示`);
    act(() => root.render(<HintPanel request={request} />));

    await act(async () => trigger()?.click());
    expect(request).toHaveBeenLastCalledWith(1);
    expect(panel()?.textContent).toContain("第 1 级提示");

    await act(async () => button(".hint-more")?.click());
    expect(request).toHaveBeenLastCalledWith(2);
    expect(panel()?.textContent).toContain("第 2 级提示");

    await act(async () => button(".hint-more")?.click());
    expect(request).toHaveBeenLastCalledWith(3);
    expect(panel()?.textContent).toContain("第 3 级提示");
    expect(button(".hint-more")).toBeNull();

    await act(async () => button(".hint-close")?.click());
    expect(panel()).toBeNull();
    expect(trigger()).not.toBeNull();

    await act(async () => trigger()?.click());
    expect(request).toHaveBeenLastCalledWith(1);
    expect(panel()?.textContent).toContain("第 1 级提示");
    expect(panel()?.textContent).not.toContain("第 3 级提示");
  });

  it("返回 null 和请求抛错都只显示同一句降级文案", async () => {
    const request = vi.fn(async () => null as string | null);
    act(() => root.render(<HintPanel request={request} />));

    await act(async () => trigger()?.click());
    expect(panel()?.textContent).toContain("暂时没想好，先写下已知条件");
    expect(button(".hint-more")).toBeNull();
    await act(async () => button(".hint-retry")?.click());
    expect(request).toHaveBeenCalledTimes(2);

    await act(async () => button(".hint-close")?.click());
    request.mockRejectedValueOnce(new Error("network"));
    await act(async () => trigger()?.click());
    expect(panel()?.textContent).toContain("暂时没想好，先写下已知条件");
    expect(button(".hint-more")).toBeNull();
  });

  it("禁用时点提示不会请求", () => {
    const request = vi.fn(async () => "提示");
    act(() => root.render(<HintPanel request={request} label="提示" disabled />));

    const control = trigger();
    expect(control?.disabled).toBe(true);
    act(() => control?.click());
    expect(request).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
  });
});
