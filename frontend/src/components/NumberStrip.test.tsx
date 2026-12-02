// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NumberStrip } from "./NumberStrip";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const items = [1, 2, 3].map((number) => ({
  key: String(number),
  label: number,
  aria: `第 ${number} 题`,
  current: number === 2,
  state: number === 1 ? "is-done" : "",
}));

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
  document.body.innerHTML = "";
});

describe("NumberStrip", () => {
  it("每个题号是一个带完整说法的按钮，当前题标 aria-current，状态类名带上", () => {
    act(() => root.render(<NumberStrip items={items} label="题号" sheetTitle="全部题号" progress="1 / 3" chipClass="bank-number" onSelect={() => {}} />));
    const chips = [...host.querySelectorAll<HTMLButtonElement>(".number-strip-row .number-chip")];
    expect(chips.map((chip) => chip.getAttribute("aria-label"))).toEqual(["第 1 题", "第 2 题", "第 3 题"]);
    expect(chips[1].getAttribute("aria-current")).toBe("true");
    expect(chips[0].classList.contains("is-done")).toBe(true);
    expect(chips[0].classList.contains("bank-number")).toBe(true);
    expect(host.textContent).toContain("1 / 3");
  });

  it("点题号按下标回调", () => {
    const onSelect = vi.fn();
    act(() => root.render(<NumberStrip items={items} label="题号" sheetTitle="全部题号" progress="1 / 3" onSelect={onSelect} />));
    act(() => host.querySelectorAll<HTMLButtonElement>(".number-strip-row .number-chip")[2].click());
    expect(onSelect).toHaveBeenCalledWith(2);
  });
});
