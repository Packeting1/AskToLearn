// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useOptionColumns } from "./useOptionColumns";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let width = 400;
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

beforeEach(() => {
  width = 400;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => width,
  });
});

afterEach(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, "clientWidth", original);
  else Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

function Probe({ labels }: { labels: string[] }) {
  const { ref, columns, style } = useOptionColumns(labels, { extra: 0, gap: 8 });
  return <div ref={ref} style={style} data-columns={columns} />;
}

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

describe("useOptionColumns", () => {
  it("短选项在宽容器里排成一行四个", () => {
    act(() => root.render(<Probe labels={["1", "2", "3", "4"]} />));
    expect(host.firstElementChild?.getAttribute("data-columns")).toBe("4");
  });

  it("放不下四个时排 2×2，不排成 3+1", () => {
    // 每个选项约 10 字宽，400px 只能放下两列。
    act(() =>
      root.render(<Probe labels={["一二三四五六七八九十", "一二三四五六七八九十", "一二三四五六七八九十", "一二三四五六七八九十"]} />),
    );
    expect(host.firstElementChild?.getAttribute("data-columns")).toBe("2");
  });

  it("窄容器里长选项退回一行一个", () => {
    width = 120;
    act(() =>
      root.render(<Probe labels={["一二三四五六七八九十", "二二三四五六七八九十", "三二三四五六七八九十", "四二三四五六七八九十"]} />),
    );
    expect(host.firstElementChild?.getAttribute("data-columns")).toBe("1");
  });
});
