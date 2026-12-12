// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { saveDraft } from "../lib/drafts";
import { COLLAPSED_STORAGE_KEY } from "../lib/conversationGroups";
import type { ConversationSubject, ConversationSummary, SearchHit } from "../lib/history";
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

it("重新展开时只列出其他新对话的未发送草稿，点开还原引用", () => {
  const onResumeDraft = vi.fn();
  const { container, update } = panel({ open: false, onResumeDraft });
  saveDraft("new", "我想追问", Date.now(), localStorage, true, "引用原文");
  saveDraft("a", "当前会话", Date.now(), localStorage, true);
  saveDraft("child", "子会话");
  update({ open: true });
  expect(container.querySelectorAll(".draft-row")).toHaveLength(1);
  act(() => container.querySelector<HTMLButtonElement>(".draft-row .search-hit")?.click());
  expect(onResumeDraft).toHaveBeenCalledWith("new", "引用原文");
});

const SAMPLES: ConversationSummary[] = [
  summary("m1", 9, { subject: "math2", topic: "极限" }),
  summary("m2", 7, { subject: "math2", topic: "极限" }),
  summary("m3", 5, { subject: "math2", topic: "导数" }),
  summary("p1", 3, { subject: "politics", topic: "马原" }),
  summary("u1", 1),
];

const PROFILE = {
  initial: "我",
  title: "设置个人资料",
  subtitle: "填一下目标院校和考试日期",
  onOpen: () => {},
};

async function accountMenu(container: HTMLElement): Promise<HTMLElement[]> {
  act(() => container.querySelector<HTMLButtonElement>(".sidebar-avatar-button")?.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return [...document.querySelectorAll<HTMLElement>(".ant-dropdown-menu-item")];
}

describe("ConversationPanel 的账号菜单", () => {
  it("头像菜单里才放我的学习，并带上到期数", async () => {
    const onOpen = vi.fn();
    const container = panel({
      profile: PROFILE,
      learning: { dueCount: 3, onOpen },
    }).container;

    const items = await accountMenu(container);
    const learning = items.find((item) => item.textContent?.includes("我的学习"));
    expect(learning?.textContent).toContain("3 个到期");
    act(() => learning?.click());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("没有到期知识点时不带数字", async () => {
    const container = panel({
      profile: PROFILE,
      learning: { dueCount: 0, onOpen: () => {} },
    }).container;
    const items = await accountMenu(container);
    expect(items.find((item) => item.textContent?.includes("我的学习"))?.textContent).toBe(
      "我的学习",
    );
  });
});

describe("ConversationPanel 的冷启动", () => {
  it("历史还没读完时显示骨架，不先闪出空状态", () => {
    const { container } = panel({ loaded: false });

    expect(container.querySelector(".conversation-skeleton")).not.toBeNull();
    expect(container.querySelectorAll(".conversation-skeleton-row")).toHaveLength(6);
    expect(container.querySelector(".ant-empty")).toBeNull();
    expect(container.textContent).not.toContain("还没有历史会话");
  });

  it("读完后空列表才显示空状态", () => {
    const { container } = panel({ loaded: true });

    expect(container.querySelector(".conversation-skeleton")).toBeNull();
    expect(container.querySelector(".ant-empty")).not.toBeNull();
  });

  it("我的学习、笔记本、真题、设置都收进头像菜单，底部不再摆一排", async () => {
    const onSettings = vi.fn();
    const container = panel({
      profile: PROFILE,
      learning: { dueCount: 0, onOpen: () => {} },
      onOpenNotebook: () => {},
      onOpenBank: () => {},
      onOpenSettings: onSettings,
    }).container;

    expect(container.querySelector(".sidebar-footer")?.querySelectorAll(".ant-btn")).toHaveLength(0);
    const items = await accountMenu(container);
    expect(items.map((item) => item.textContent)).toEqual([
      "个人资料",
      "我的学习",
      "笔记本",
      "真题",
      "设置",
    ]);

    act(() => items.find((item) => item.textContent === "设置")?.click());
    expect(onSettings).toHaveBeenCalledTimes(1);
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

    const row = container.querySelector<HTMLElement>(".sidebar-profile");
    expect(row?.querySelector(".profile-avatar")?.textContent).toBe("清");
    expect(row?.textContent).toContain("清华 计算机");
    expect(row?.textContent).toContain("距考试还有 40 天");
    const footer = container.querySelector(".sidebar-footer");
    expect(footer?.firstElementChild).toBe(row);

    act(() => row?.querySelector<HTMLButtonElement>(".sidebar-profile-text")?.click());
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

describe("ConversationPanel 的置顶", () => {
  it("置顶的单独排在最前，不再出现在学科组里，带图钉", () => {
    const items = [
      summary("m1", 9, { subject: "math2", topic: "极限" }),
      summary("pin", 1, { subject: "math2", topic: "极限", pinned: 5 }),
      summary("u1", 2),
    ];
    const { container } = panel({ items, activeId: "m1" });

    const titles = [...container.querySelectorAll(".sidebar-section-title")].map((n) => n.textContent);
    expect(titles).toEqual(["置顶"]);
    expect(rowText(container)).toEqual(["pin", "m1", "u1"]);
    expect(rows(container)[0].querySelector(".pin-mark")).not.toBeNull();
    expect(groupCounts(container)).toEqual(["1", "1"]);
  });

  it("没有分类时置顶之后接「最近」", () => {
    const { container } = panel({ items: [summary("a", 2, { pinned: 1 }), summary("b", 1)] });
    const titles = [...container.querySelectorAll(".sidebar-section-title")].map((n) => n.textContent);
    expect(titles).toEqual(["置顶", "最近"]);
    expect(rowText(container)).toEqual(["a", "b"]);
  });
});

describe("ConversationPanel 的搜索", () => {
  const hit = (id: string, extra: Partial<SearchHit> = {}): SearchHit => ({
    id,
    title: id,
    updatedAt: 1,
    ...extra,
  });

  async function typeQuery(container: HTMLElement, value: string) {
    let input = container.querySelector<HTMLInputElement>(".sidebar-search input");
    if (!input) {
      act(() =>
        container.querySelector<HTMLButtonElement>(".sidebar-search-toggle")?.click(),
      );
      input = container.querySelector<HTMLInputElement>(".sidebar-search input");
    }
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function settle() {
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("没传 onSearch 就没有搜索框", () => {
    expect(panel().container.querySelector(".sidebar-search")).toBeNull();
  });

  it("默认只在新对话旁边放搜索按钮，展开后新对话收成 +", () => {
    const { container } = panel({ items: SAMPLES, onSearch: async () => [] });
    const newButton = () => container.querySelector<HTMLButtonElement>(".sidebar-new");
    const toggle = () => container.querySelector<HTMLButtonElement>(".sidebar-search-toggle");

    expect(container.querySelector(".sidebar-search")).toBeNull();
    expect(toggle()).not.toBeNull();
    expect(newButton()?.textContent).toContain("新对话");

    act(() => toggle()?.click());
    expect(container.querySelector(".sidebar-search")).not.toBeNull();
    expect(newButton()?.textContent).toBe("");
    expect(newButton()?.getAttribute("aria-label")).toBe("新对话");
    expect(container.querySelector(".sidebar-new-compact")).not.toBeNull();
    expect(toggle()).toBeNull();

    act(() => container.querySelector<HTMLButtonElement>(".sidebar-search-close")?.click());
    expect(container.querySelector(".sidebar-search")).toBeNull();
    expect(newButton()?.textContent).toContain("新对话");
  });

  it("防抖后搜索，显示标题和高亮的片段，点结果打开会话", async () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    const onSearch = vi.fn(async () => [
      hit("t", { title: "泰勒公式", snippet: "…用泰勒公式展开…", pinned: 3,
        target: { conversationId: "t", messageId: "q1" } }),
    ]);
    const { container } = panel({ items: SAMPLES, onSearch, onSelect });

    await typeQuery(container, "泰勒");
    expect(onSearch).not.toHaveBeenCalled();
    await settle();

    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch.mock.calls[0]).toEqual(["泰勒", expect.objectContaining({ signal: expect.anything() })]);
    // 搜索时分组和普通列表都隐藏。
    expect(container.querySelector(".conversation-groups")).toBeNull();
    expect(container.querySelector(".search-hit-snippet")?.textContent).toBe("…用泰勒公式展开…");
    expect([...container.querySelectorAll("mark")].map((n) => n.textContent)).toEqual(["泰勒", "泰勒"]);
    expect(container.querySelector(".search-hit .pin-mark")).not.toBeNull();

    act(() => container.querySelector<HTMLButtonElement>(".search-hit")?.click());
    expect(onSelect).toHaveBeenCalledWith("t", "q1");
  });

  it("selects the conversation that owns a matched child message", async () => {
    vi.useFakeTimers();
    const onSearch = vi.fn(async () => [
      hit("parent", {
        target: { conversationId: "child", messageId: "child-message" },
        snippet: "matched message",
      }),
    ]);
    const onSelect = vi.fn();
    const { container } = panel({ onSearch, onSelect });

    await typeQuery(container, "match");
    await settle();
    act(() => container.querySelector<HTMLButtonElement>(".search-hit")?.click());

    expect(onSelect).toHaveBeenCalledWith("child", "child-message");
  });

  it("搜索失败给重试，重试后显示结果", async () => {
    vi.useFakeTimers();
    let fail = true;
    const onSearch = vi.fn(async () => {
      if (fail) throw new Error("offline");
      return [hit("retry-ok")];
    });
    const { container } = panel({ items: SAMPLES, onSearch });

    await typeQuery(container, "泰勒");
    await settle();
    expect(container.querySelector(".search-status")?.textContent).toContain("搜索失败了");

    fail = false;
    act(() => container.querySelector<HTMLButtonElement>(".search-retry")?.click());
    await settle();
    expect(container.querySelector(".search-hit-title")?.textContent).toBe("retry-ok");
  });

  it("没有结果给一句说明，清空后回到原列表", async () => {
    vi.useFakeTimers();
    const { container } = panel({ items: SAMPLES, onSearch: async () => [] });

    await typeQuery(container, "没有");
    await settle();
    expect(container.querySelector(".search-status")?.textContent).toBe("没有找到包含“没有”的会话");

    await typeQuery(container, "");
    expect(container.querySelector(".search-status")).toBeNull();
    expect(rowText(container)).toEqual(["m1", "m2", "m3", "p1", "u1"]);
  });

  it("过期的搜索结果被丢掉", async () => {
    vi.useFakeTimers();
    let resolveFirst: (hits: SearchHit[]) => void = () => {};
    const onSearch = vi
      .fn<NonNullable<Props["onSearch"]>>()
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce([hit("second")]);
    const { container } = panel({ items: SAMPLES, onSearch });

    await typeQuery(container, "甲");
    await settle();
    await typeQuery(container, "乙");
    await settle();
    await act(async () => resolveFirst([hit("first")]));

    expect([...container.querySelectorAll(".search-hit-title")].map((n) => n.textContent)).toEqual([
      "second",
    ]);
  });
});
