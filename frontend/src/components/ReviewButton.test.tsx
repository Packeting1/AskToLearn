// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReviewButton } from "./ReviewButton";

const addConcept = vi.hoisted(() => vi.fn());
vi.mock("../lib/learning", () => ({ addConcept }));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const containers: HTMLElement[] = [];

afterEach(() => {
  containers.splice(0).forEach((container) => container.remove());
  document.body.innerHTML = "";
  addConcept.mockReset();
});

async function render(props: Parameters<typeof ReviewButton>[0] = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  containers.push(container);
  await act(async () => {
    createRoot(container).render(
      <AntApp>
        <ReviewButton {...props} />
      </AntApp>,
    );
  });
  return container;
}

const field = () => document.body.querySelector<HTMLInputElement>('input[aria-label="知识点名称"]');
const submitButton = () => document.body.querySelector<HTMLButtonElement>('form button[type="submit"]');

async function openPopover(container: HTMLElement) {
  await act(async () => container.querySelector<HTMLButtonElement>("button")?.click());
}

describe("ReviewButton", () => {
  it("点开后输入框预填知识点名，确认就加入复习并通知外面", async () => {
    addConcept.mockResolvedValue({ name: "洛必达法则", display: "洛必达法则", created: true });
    const onAdded = vi.fn();
    const container = await render({ defaultName: "洛必达法则", onAdded });

    await openPopover(container);
    expect(field()?.value).toBe("洛必达法则");

    await act(async () => submitButton()?.click());

    expect(addConcept).toHaveBeenCalledWith("洛必达法则");
    expect(onAdded).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain("已加入复习，今天就会出现在到期里");
  });

  it("只显示图标，不显示文字", async () => {
    const container = await render();

    const trigger = container.querySelector<HTMLButtonElement>(".review-button");
    expect(trigger?.textContent).toBe("");
    expect(trigger?.getAttribute("aria-label")).toBe("加入复习");
    expect(trigger?.querySelector("svg")).not.toBeNull();
  });

  it("名字是空的时不能提交", async () => {
    const container = await render();

    await openPopover(container);

    expect(field()?.value).toBe("");
    expect(submitButton()?.disabled).toBe(true);
    expect(addConcept).not.toHaveBeenCalled();
  });

  it("后端拒绝时显示原因，不通知外面", async () => {
    addConcept.mockRejectedValue(new Error("知识点名最多 30 个字"));
    const onAdded = vi.fn();
    const container = await render({ defaultName: "极限", onAdded });

    await openPopover(container);
    await act(async () => submitButton()?.click());

    expect(onAdded).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("知识点名最多 30 个字");
  });
});
