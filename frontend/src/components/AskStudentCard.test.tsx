// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ToolCall } from "../lib/messages";
import { AskStudentCard } from "./AskStudentCard";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function call(input: unknown): ToolCall {
  return { key: "s1", name: "ask_student", state: "input-available", input };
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

function render(input: unknown) {
  const onAnswer = vi.fn();
  act(() => root.render(<AskStudentCard tool={call(input)} onAnswer={onAnswer} />));
  return onAnswer;
}

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.replace(/\s/g, "") === label);

function type(value: string) {
  const field = host.querySelector("input") as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("AskStudentCard", () => {
  it("显示问题和选项，点选项交回 choice", () => {
    const onAnswer = render({ question: "你准备考哪里？", options: ["北大", "清华"], allow_text: false });
    expect(host.textContent).toContain("你准备考哪里");
    expect(host.querySelector("input")).toBeNull();
    act(() => button("清华")?.click());
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ choice: 1 });
  });

  it("allow_text 时有文字输入，空白不能提交，提交交回 text", () => {
    const onAnswer = render({ question: "每天学几小时？", options: [], allow_text: true });
    expect(button("提交")?.disabled).toBe(true);
    type("   ");
    expect(button("提交")?.disabled).toBe(true);

    type(" 6 小时 ");
    act(() => button("提交")?.click());
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ text: "6 小时" });
  });

  it("以后再说交回 skipped", () => {
    const onAnswer = render({ question: "q", options: ["a"], allow_text: true });
    act(() => button("以后再说")?.click());
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ skipped: true });
  });

  it("不抢焦点", () => {
    render({ question: "q", options: [], allow_text: true });
    expect(document.activeElement).toBe(document.body);
  });

  it("入参不合法时什么都不画", () => {
    render({ options: [] });
    expect(host.innerHTML).toBe("");
  });
});
