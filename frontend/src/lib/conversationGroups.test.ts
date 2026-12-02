import { describe, expect, it } from "vitest";

import {
  COLLAPSED_STORAGE_KEY,
  UNCLASSIFIED_KEY,
  UNTITLED_TOPIC_LABEL,
  groupConversations,
  groupKeysOf,
  loadCollapsed,
  saveCollapsed,
  subjectKey,
  topicKey,
} from "./conversationGroups";
import type { ConversationSummary } from "./history";

function summary(
  id: string,
  updatedAt: number,
  extra: Partial<ConversationSummary> = {},
): ConversationSummary {
  return { id, title: id, updatedAt, ...extra };
}

function memoryStorage(initial?: string) {
  let value = initial ?? null;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
}

describe("groupConversations", () => {
  it("学科按组内最近更新时间排，考点和会话也按最近更新排", () => {
    const groups = groupConversations([
      summary("a", 100, { subject: "math2", topic: "极限" }),
      summary("b", 300, { subject: "math2", topic: "极限" }),
      summary("c", 200, { subject: "math2", topic: "导数" }),
      summary("d", 400, { subject: "politics", topic: "马原" }),
      summary("e", 50, { subject: "english2", topic: "阅读" }),
    ]);

    expect(groups.classified).toBe(true);
    expect(groups.subjects.map((group) => [group.subject, group.count, group.updatedAt])).toEqual([
      ["politics", 1, 400],
      ["math2", 3, 300],
      ["english2", 1, 50],
    ]);
    expect(groups.subjects[1].label).toBe("数学二");
    expect(groups.subjects[1].topics.map((topic) => [topic.topic, topic.items.map((item) => item.id)])).toEqual([
      ["极限", ["b", "a"]],
      ["导数", ["c"]],
    ]);
    expect(groups.unclassified).toEqual([]);
  });

  it("没有学科（旧记录、判成 other）的会话进未分类，按最近更新排", () => {
    const groups = groupConversations([
      summary("old", 10),
      summary("new", 900),
      summary("math", 500, { subject: "math2", topic: "极限" }),
    ]);

    expect(groups.subjects.map((group) => group.subject)).toEqual(["math2"]);
    expect(groups.unclassified.map((item) => item.id)).toEqual(["new", "old"]);
  });

  it("一条都没分类：subjects 为空、classified 为 false，全部留在未分类（侧栏退回「最近」）", () => {
    const groups = groupConversations([summary("a", 1), summary("b", 2)]);
    expect(groups.subjects).toEqual([]);
    expect(groups.classified).toBe(false);
    expect(groups.unclassified.map((item) => item.id)).toEqual(["b", "a"]);
  });

  it("后端没给考点时归到「其他考点」，多条空考点合成一组", () => {
    const groups = groupConversations([
      summary("a", 10, { subject: "cs408", topic: "" }),
      summary("b", 20, { subject: "cs408", topic: "   " }),
      summary("c", 30, { subject: "cs408", topic: "线性表" }),
    ]);

    const topics = groups.subjects[0].topics.map((topic) => [topic.topic, topic.label, topic.items.length]);
    expect(topics).toEqual([
      ["线性表", "线性表", 1],
      ["", UNTITLED_TOPIC_LABEL, 2],
    ]);
  });

  it("不改动传进来的数组", () => {
    const items = [summary("a", 1, { subject: "math2" }), summary("b", 2)];
    const copy = [...items];
    groupConversations(items);
    expect(items).toEqual(copy);
  });
});

describe("分组键与折叠状态", () => {
  it("当前会话所在的学科 / 考点键", () => {
    expect(groupKeysOf(summary("a", 1, { subject: "math2", topic: " 极限 " }))).toEqual([
      subjectKey("math2"),
      topicKey("math2", "极限"),
    ]);
    expect(groupKeysOf(summary("b", 1))).toEqual([UNCLASSIFIED_KEY]);
    expect(groupKeysOf(undefined)).toEqual([UNCLASSIFIED_KEY]);
    expect(subjectKey("cs408")).toBe("subject:cs408");
    expect(topicKey("cs408", "线性表")).toBe("topic:cs408:线性表");
  });

  it("收起的组能存下来再读回；存坏了就当全部展开", () => {
    const storage = memoryStorage();
    saveCollapsed([subjectKey("math2"), topicKey("math2", "极限")], storage);
    expect(storage.getItem()).toBe(
      JSON.stringify(["subject:math2", "topic:math2:极限"]),
    );
    expect(loadCollapsed(storage)).toEqual(["subject:math2", "topic:math2:极限"]);

    expect(loadCollapsed(memoryStorage())).toEqual([]);
    expect(loadCollapsed(memoryStorage("{不是 JSON"))).toEqual([]);
    expect(loadCollapsed(memoryStorage(JSON.stringify({ wrong: true })))).toEqual([]);
    expect(loadCollapsed(memoryStorage(JSON.stringify(["ok", 3, null])))).toEqual(["ok"]);
    expect(COLLAPSED_STORAGE_KEY).toBe("asktolearn.groups.collapsed");
  });

  it("存储不可用时读写都不抛", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadCollapsed(broken)).toEqual([]);
    expect(() => saveCollapsed(["x"], broken)).not.toThrow();
  });
});
