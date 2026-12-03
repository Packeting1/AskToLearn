// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DailyWrapText } from "../lib/wrap";
import { DailyWrap } from "./DailyWrap";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const roots: Root[] = [];

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  document.body.innerHTML = "";
});

const LINES: DailyWrapText = {
  done: "今天完成 2/3 项计划。",
  owed: "还欠：1 项计划，2 个知识点到期。",
  next: "明天先做：看一道极限错题。",
};

function render(over: Partial<DailyWrapText> = {}, onDismiss = vi.fn()) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() =>
    root.render(<DailyWrap wrap={{ ...LINES, ...over }} onDismiss={onDismiss} />),
  );
  return { host, onDismiss };
}

describe("DailyWrap", () => {
  it("标题和三行都在，点「知道了」交给外面关闭", () => {
    const { host, onDismiss } = render();

    expect(host.textContent).toContain("今天收个尾");
    expect(host.textContent).toContain("今天完成 2/3 项计划");
    expect(host.textContent).toContain("2 个知识点到期");
    expect(host.textContent).toContain("明天先做：看一道极限错题");
    expect(host.querySelectorAll(".daily-wrap-line")).toHaveLength(3);

    const button = host.querySelector("button");
    expect(button?.textContent).toBe("知道了");
    act(() => button?.click());
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("没有明天第一步时只留两行，不占空高度", () => {
    const { host } = render({ next: "  " });

    expect(host.textContent).not.toContain("明天先做");
    expect(host.querySelectorAll(".daily-wrap-line")).toHaveLength(2);
  });

  it("明天一步没有前缀时补上，避免卡片里出现两套说法", () => {
    const { host } = render({ next: "看一道错题" });
    expect(host.textContent).toContain("明天先做：看一道错题");
  });
});
