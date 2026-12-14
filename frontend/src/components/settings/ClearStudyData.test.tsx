// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import * as http from "../../lib/http";
import { ClearStudyData } from "./ClearStudyData";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

it("全选后可撤掉单项，返回保留选择，仅在最终确认后清除对应类别", async () => {
  const call = vi.spyOn(http, "call").mockResolvedValue(new Response());
  const root = createRoot(document.createElement("div"));
  const onCleared = vi.fn();
  const close = vi.fn();
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.study-clear-options input')];
  const ok = () => document.querySelector<HTMLButtonElement>(".ant-modal-footer .ant-btn-primary")!;
  try {
    await act(async () => root.render(<AntApp><ClearStudyData onClose={close} onCleared={onCleared} /></AntApp>));
    expect(ok().disabled).toBe(true);
    act(() => boxes()[0].click());
    expect(boxes().every(box => box.checked)).toBe(true);
    act(() => boxes()[2].click());
    act(() => ok().click());
    expect(call).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("确认永久删除");
    act(() => document.querySelector<HTMLButtonElement>(".ant-modal-footer button")!.click());
    expect(boxes().map(box => box.checked)).toEqual([false, true, false, true]);
    act(() => ok().click());
    await act(async () => ok().click());
    expect(call).toHaveBeenCalledExactlyOnceWith(http.backendRequest, "/learning/clear", "POST", { categories: ["learning", "plan"] });
    expect(onCleared).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.restoreAllMocks();
  }
});
