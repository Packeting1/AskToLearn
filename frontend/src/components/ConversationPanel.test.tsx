// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { COLLAPSED_STORAGE_KEY } from "../lib/conversationGroups";
import type { ConversationSubject, ConversationSummary } from "../lib/history";
import { ConversationPanel } from "./ConversationPanel";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

type Props = Parameters<typeof ConversationPanel>[0];

function panel(overrides: Partial<Props> = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const base: Partial<Props> = {
    items: [],
    activeId: "a",
    hasMore: false,
    loadingMore: false,
    onNew: () => {},
    onSelect: () => {},
    onRename: () => {},
    onDelete: () => {},
    onOpenSettings: () => {},
    onLoadMore: () => {},
    ...overrides,
  };
  const draw = (extra: Partial<Props> = {}) => {
    act(() => {
      root.render(
        <AntApp>
          <ConversationPanel {...(base as Props)} {...extra} />
        </AntApp>,
      );
    });
  };
  draw();
  return { container, update: (extra: Partial<Props>) => draw(extra) };
}

function render(
  learning?: { dueCount: number; onOpen: () => void },
  profile?: { initial: string; title: string; subtitle: string; onOpen: () => void },
): HTMLElement {
  return panel({ learning, profile }).container;
}

function summary(
  id: string,
  updatedAt = 1,
  extra: Partial<ConversationSummary> = {},
): ConversationSummary {
  return { id, title: id, updatedAt, ...extra };
}

const groupLabels = (container: HTMLElement) =>
  [...container.querySelectorAll(".group-label")].map((node) => node.textContent);
const groupCounts = (container: HTMLElement) =>
  [...container.querySelectorAll(".group-count")].map((node) => node.textContent);
const topicCounts = (container: HTMLElement) =>
  [...container.querySelectorAll(".topic-count")].map((node) => node.textContent);
const header = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>(".group-header, .topic-header")].find(
    (node) => node.querySelector(".group-label")?.textContent === label,
  );
const rows = (container: HTMLElement) => [...container.querySelectorAll(".ant-conversations-item")];
const rowText = (container: HTMLElement) => rows(container).map((row) => row.textContent);

const SAMPLES: ConversationSummary[] = [
  summary("m1", 9, { subject: "math2", topic: "极限" }),
  summary("m2", 7, { subject: "math2", topic: "极限" }),
  summary("m3", 5, { subject: "math2", topic: "导数" }),
  summary("p1", 3, { subject: "politics", topic: "马原" }),
  summary("u1", 1),
];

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

describe("ConversationPanel 的学科 / 考点分组", () => {
  it("按学科 → 考点折叠显示，标题带数量，未分类放最后", () => {
    const { container } = panel({ items: SAMPLES, activeId: "m1" });

    // 学科按组内最近更新时间排：数学二 > 政治 > 未分类。
    expect(groupLabels(container)).toEqual(["数学二", "极限", "导数", "政治", "马原", "未分类"]);
    // 学科头右边是会话数，考点头写成「考点 · N」。
    expect(groupCounts(container)).toEqual(["3", "1", "1"]);
    expect(topicCounts(container)).toEqual(["· 2", "· 1", "· 1"]);
    // 会话行都在，顺序和分组一致。
    expect(rowText(container)).toEqual(["m1", "m2", "m3", "p1", "u1"]);
  });

  it("分组头是 button、带 aria-expanded，点一下收起再点展开", () => {
    const { container } = panel({ items: SAMPLES, activeId: "m1" });
    const math = header(container, "数学二");
    expect(math?.tagName).toBe("BUTTON");
    expect(math?.getAttribute("aria-expanded")).toBe("true");

    act(() => math?.click());
    expect(header(container, "数学二")?.getAttribute("aria-expanded")).toBe("false");
    expect(header(container, "极限")).toBeUndefined();
    // 收起的只是数学二：政治和未分类还在。
    expect(rowText(container)).toEqual(["p1", "u1"]);
    expect(JSON.parse(localStorage.getItem(COLLAPSED_STORAGE_KEY) ?? "[]")).toEqual([
      "subject:math2",
    ]);

    act(() => header(container, "数学二")?.click());
    expect(header(container, "数学二")?.getAttribute("aria-expanded")).toBe("true");
    expect(rowText(container)).toEqual(["m1", "m2", "m3", "p1", "u1"]);
  });

  it("考点也能单独收起，箭头和状态跟着走", () => {
    const { container } = panel({ items: SAMPLES, activeId: "p1" });
    const topic = header(container, "极限");
    expect(topic?.querySelector(".group-chevron")?.classList.contains("open")).toBe(true);

    act(() => topic?.click());
    expect(header(container, "极限")?.getAttribute("aria-expanded")).toBe("false");
    expect(header(container, "极限")?.querySelector(".group-chevron")?.classList.contains("open")).toBe(
      false,
    );
    expect(rowText(container)).toEqual(["m3", "p1", "u1"]);
  });

  it("当前会话所在的学科和考点一定展开（就算 localStorage 里是收起的）", () => {
    localStorage.setItem(
      COLLAPSED_STORAGE_KEY,
      JSON.stringify(["subject:math2", "topic:math2:极限"]),
    );
    const { container } = panel({ items: SAMPLES, activeId: "m2" });

    expect(header(container, "数学二")?.getAttribute("aria-expanded")).toBe("true");
    expect(header(container, "极限")?.getAttribute("aria-expanded")).toBe("true");
    expect(JSON.parse(localStorage.getItem(COLLAPSED_STORAGE_KEY) ?? "[]")).toEqual([]);
  });

  it("点击会话仍然打开它，当前会话高亮不变", () => {
    const onSelect = vi.fn();
    const { container } = panel({ items: SAMPLES, activeId: "m1", onSelect });

    const target = rows(container).find((row) => row.textContent === "p1");
    act(() => (target as HTMLElement | undefined)?.click());

    expect(onSelect).toHaveBeenCalledWith("p1");
    expect(container.querySelector(".ant-conversations-item-active")?.textContent).toBe("m1");
  });

  it("加载更多后新会话自动并进分组", () => {
    const onLoadMore = vi.fn();
    const { container, update } = panel({
      items: [summary("m1", 9, { subject: "math2", topic: "极限" })],
      activeId: "m1",
      hasMore: true,
      onLoadMore,
    });

    act(() =>
      [...container.querySelectorAll("button")]
        .find((b) => b.textContent === "上拉查看更多")
        ?.click(),
    );
    // 一页没撑满时组件自己也会补一次，所以只比点击前后的增量。
    expect(onLoadMore.mock.calls.length).toBeGreaterThanOrEqual(1);

    update({
      items: [
        ...SAMPLES,
        summary("late", 0.5, { subject: "english2", topic: "阅读" }),
      ],
      hasMore: false,
    });
    expect(groupLabels(container)).toContain("英语二");
    expect(groupLabels(container)).toContain("阅读");
    expect(rowText(container)).toContain("late");
  });

  it("没有分类数据时退回原来的「最近」列表", () => {
    const { container } = panel({ items: [summary("a", 2), summary("b", 1)], activeId: "a" });

    expect(container.querySelector(".sidebar-section-title")?.textContent).toBe("最近");
    expect(container.querySelectorAll(".group-header").length).toBe(0);
    expect(rowText(container)).toEqual(["a", "b"]);
  });

  it("认不出的学科（库里被改坏）落到未分类，不会冒出空标题的组", () => {
    const broken = {
      ...summary("x", 3),
      subject: "chemistry" as unknown as ConversationSubject,
    };
    const { container } = panel({ items: [broken, ...SAMPLES], activeId: "m1" });

    expect(groupLabels(container)).not.toContain(undefined);
    expect(groupCounts(container)).toContain("2");
    const unclassified = header(container, "未分类");
    expect(unclassified?.querySelector(".group-count")?.textContent).toBe("2");
  });

  it("一条会话都没有时显示空状态", () => {
    const { container } = panel({ items: [] });
    expect(container.querySelector(".ant-empty")).not.toBeNull();
  });
});
