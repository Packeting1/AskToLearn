// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConversationPanel } from "./ConversationPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

afterEach(() => document.body.replaceChildren());

function render(
  learning?: { dueCount: number; onOpen: () => void },
  profile?: { initial: string; title: string; subtitle: string; onOpen: () => void },
): HTMLElement {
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
          profile={profile}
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

describe("ConversationPanel 的个人资料行", () => {
  it("排在最上面，显示头像字和目标，点了进个人资料", () => {
    const onOpen = vi.fn();
    const container = render(undefined, {
      initial: "清",
      title: "清华 计算机",
      subtitle: "距考试还有 40 天",
      onOpen,
    });

    const row = container.querySelector<HTMLButtonElement>(".sidebar-profile");
    expect(row?.querySelector(".profile-avatar")?.textContent).toBe("清");
    expect(row?.textContent).toContain("清华 计算机");
    expect(row?.textContent).toContain("距考试还有 40 天");
    const footer = container.querySelector(".sidebar-footer");
    expect(footer?.firstElementChild).toBe(row);

    act(() => row?.click());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("没有画像时显示「设置个人资料」", () => {
    const container = render(undefined, {
      initial: "我",
      title: "设置个人资料",
      subtitle: "填一下目标院校和考试日期",
      onOpen: () => {},
    });
    expect(container.querySelector(".sidebar-profile")?.textContent).toContain("设置个人资料");
  });
});
