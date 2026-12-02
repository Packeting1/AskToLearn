// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DraftBoard } from "./DraftBoard";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const hosts: HTMLElement[] = [];

function render(props: Partial<Parameters<typeof DraftBoard>[0]> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  const onClose = vi.fn();
  const onChange = vi.fn();
  act(() => {
    createRoot(host).render(
      <DraftBoard title="2016 数学二 · 草稿" strokes={[]} onChange={onChange} onClose={onClose} {...props} />,
    );
  });
  return { onClose, onChange };
}

afterEach(() => {
  hosts.splice(0).forEach((host) => host.remove());
  document.body.innerHTML = "";
});

describe("DraftBoard", () => {
  it("右上角写着这是哪份卷的草稿，没有笔迹时撤销和清空是禁用的", () => {
    render();
    const board = document.body.querySelector(".draft-board");
    expect(board?.textContent).toContain("2016 数学二 · 草稿");
    for (const label of ["撤销", "清空"]) {
      const button = [...document.body.querySelectorAll("button")].find((item) =>
        item.textContent?.includes(label),
      );
      expect(button?.disabled).toBe(true);
    }
  });

  it("默认半屏，点全屏展开、再点缩回半屏", () => {
    render();
    const board = () => document.body.querySelector(".draft-board");
    expect(board()?.classList.contains("is-full")).toBe(false);

    const toggle = (label: string) =>
      document.body.querySelector<HTMLButtonElement>(`.draft-board [aria-label="${label}"]`);
    act(() => toggle("展开全屏")?.click());
    expect(board()?.classList.contains("is-full")).toBe(true);

    act(() => toggle("缩回半屏")?.click());
    expect(board()?.classList.contains("is-full")).toBe(false);
  });

  it("点收起和按 Esc 都关掉，Esc 不会传出去连抽屉一起关", () => {
    const { onClose } = render();
    act(() => [...document.body.querySelectorAll("button")].find((item) => item.textContent?.includes("收起"))?.click());
    expect(onClose).toHaveBeenCalledOnce();

    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    window.removeEventListener("keydown", outer);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(outer).not.toHaveBeenCalled();
  });

  it("重新打开时把上次的笔迹交进来，按钮不再禁用", () => {
    render({ strokes: [{ points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] }] });
    const undo = [...document.body.querySelectorAll("button")].find((item) => item.textContent?.includes("撤销"));
    expect(undo?.disabled).toBe(false);
  });
});
