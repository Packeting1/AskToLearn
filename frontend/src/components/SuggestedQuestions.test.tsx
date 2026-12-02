// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SuggestedQuestions } from "./SuggestedQuestions";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const hosts: HTMLElement[] = [];

function render(items: string[], onPick = vi.fn()) {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  act(() => {
    createRoot(host).render(<SuggestedQuestions items={items} onPick={onPick} />);
  });
  return { host, onPick };
}

afterEach(() => {
  hosts.splice(0).forEach((host) => host.remove());
  document.body.innerHTML = "";
});

describe("SuggestedQuestions", () => {
  it("一行最多三颗气泡，点一条就把这句话交出去", () => {
    const { host, onPick } = render(["举个例子", "为什么", "再来一题", "有陷阱吗"]);

    const chips = [...host.querySelectorAll("button.suggested-chip")];
    expect(chips.map((chip) => chip.textContent)).toEqual(["举个例子", "为什么", "再来一题"]);

    act(() => (chips[1] as HTMLElement).click());
    expect(onPick).toHaveBeenCalledExactlyOnceWith("为什么");
  });

  it("没有建议时什么都不渲染", () => {
    const { host } = render([]);
    expect(host.innerHTML).toBe("");
  });
});
