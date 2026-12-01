// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConversationPanel } from "./ConversationPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

afterEach(() => document.body.replaceChildren());

function render(learning?: { dueCount: number; onOpen: () => void }): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  act(() => {
    createRoot(container).render(
      <AntApp>
        <ConversationPanel
          items={[]}
          activeId="a"
          hasMore={false}
          loadingMore={false}
          onNew={() => {}}
          onSelect={() => {}}
          onRename={() => {}}
          onDelete={() => {}}
          onOpenSettings={() => {}}
          onLoadMore={() => {}}
          learning={learning}
        />
      </AntApp>,
    );
  });
  return container;
}

const learningButton = (container: HTMLElement) =>
  [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("我的学习"));

describe("ConversationPanel 的\"我的学习\"入口", () => {
  it("后端没开记忆时不显示", () => {
    expect(learningButton(render())).toBeUndefined();
  });

  it("显示到期数徽标，点击打开面板", () => {
    const onOpen = vi.fn();
    const container = render({ dueCount: 3, onOpen });

    const button = learningButton(container);
    expect(button?.querySelector(".ant-badge-count")?.textContent).toContain("3");
    act(() => button?.click());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("没有到期的知识点时不显示徽标", () => {
    const container = render({ dueCount: 0, onOpen: () => {} });
    expect(learningButton(container)?.querySelector(".ant-badge-count")).toBeNull();
  });
});
