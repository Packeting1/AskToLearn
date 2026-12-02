import { describe, expect, it } from "vitest";

import {
  type BankStats,
  MIN_PAPERS,
  TOPIC_LIMIT,
  UNCHAPTERED_LABEL,
  fetchHeatmap,
  fetchStats,
  fetchTopics,
  sampleLabel,
  sampleOf,
  topicGroups,
} from "./bankStats";

function respond(body: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { request, calls };
}

const empty = { key: "合计", questions: 0, score: 0, choice: 0, text: 0 };

function stats(overrides: Partial<BankStats> = {}): BankStats {
  return {
    subject: "politics",
    by: "year",
    total: { ...empty, questions: 418 },
    groups: [],
    answers: [],
    coverage: [{ subject: "politics", years: [2016, 2024], questions: 418 }],
    ...overrides,
  };
}

describe("fetchStats", () => {
  it("按科目和维度查，路径定死", async () => {
    const { request, calls } = respond(stats());
    await fetchStats("english2", "tag", undefined, request);
    expect(calls[0].url).toBe("/bank/stats?subject=english2&by=tag");
  });

  it("后端报错时抛出人话", async () => {
    const { request } = respond({ detail: "没有配置题库（ASKTOLEARN_BANK_PATH 为空）" }, 404);
    await expect(fetchStats("politics", "year", undefined, request)).rejects.toThrow("没有配置题库");
  });
});

describe("考点受控词表", () => {
  it("按科目取词表，路径定死", async () => {
    const { request, calls } = respond({
      chapters: [{ chapter: "线性表", topics: [{ topic: "链表", questions: 3 }] }],
    });
    const chapters = await fetchTopics("cs408", undefined, request);
    expect(calls[0].url).toBe("/bank/topics?subject=cs408");
    expect(chapters).toEqual([{ chapter: "线性表", topics: [{ topic: "链表", questions: 3 }] }]);
  });

  it("后端报错时抛出人话", async () => {
    const { request } = respond({ detail: "没有配置题库（ASKTOLEARN_BANK_PATH 为空）" }, 404);
    await expect(fetchTopics("cs408", undefined, request)).rejects.toThrow("没有配置题库");
  });

  it("408 按章分组，题目数量写在选项里", () => {
    expect(
      topicGroups([
        { chapter: "", topics: [{ topic: "综合应用题", questions: 7 }] },
        { chapter: "线性表", topics: [{ topic: "链表", questions: 12 }] },
      ]),
    ).toEqual([
      { label: UNCHAPTERED_LABEL, options: [{ label: "综合应用题（7 题）", value: "综合应用题" }] },
      { label: "线性表", options: [{ label: "链表（12 题）", value: "链表" }] },
    ]);
  });

  it("没有章节的科目平铺，不带分组标签", () => {
    expect(
      topicGroups([
        {
          chapter: "",
          topics: [
            { topic: "阅读理解", questions: 20 },
            { topic: "翻译", questions: 1 },
          ],
        },
      ]),
    ).toEqual([
      { label: "阅读理解（20 题）", value: "阅读理解" },
      { label: "翻译（1 题）", value: "翻译" },
    ]);
  });

  it("每章最多列 TOPIC_LIMIT 个考点", () => {
    const topics = Array.from({ length: TOPIC_LIMIT + 5 }, (_, index) => ({
      topic: `考点${index}`,
      questions: index + 1,
    }));
    expect(topicGroups([{ chapter: "", topics }])).toHaveLength(TOPIC_LIMIT);
    expect(TOPIC_LIMIT).toBe(30);
  });

  it("题库没导入时是空数组，下拉也就是空的", () => {
    expect(topicGroups([])).toEqual([]);
  });
});

describe("样本口径", () => {
  it("后端给了 sample 就用它", () => {
    const value = sampleOf(stats({ sample: { papers: 11, questions: 418 } }), "politics");
    expect(value).toEqual({ papers: 11, questions: 418, from: 2016, to: 2024 });
  });

  it("旧后端没有 sample 时用覆盖年份和总题数自己算", () => {
    expect(sampleOf(stats(), "politics")).toEqual({ papers: 2, questions: 418, from: 2016, to: 2024 });
    expect(sampleOf(stats({ coverage: [] }), "politics")).toEqual({ papers: 0, questions: 418 });
  });

  it("口径文案写清年份、套数和题数", () => {
    expect(sampleLabel({ papers: 11, questions: 418, from: 2016, to: 2026 })).toBe("2016–2026，11 套卷、418 题");
    expect(sampleLabel({ papers: 1, questions: 48, from: 2025, to: 2025 })).toBe("2025，1 套卷、48 题");
    expect(sampleLabel({ papers: 2, questions: 96 })).toBe("2 套卷、96 题");
  });

  it("少于两份卷子只能当描述", () => {
    expect(MIN_PAPERS).toBe(2);
    expect(sampleOf(stats(), "politics").papers).toBeGreaterThanOrEqual(MIN_PAPERS);
  });
});

describe("考点 × 年份", () => {
  it("每个考点取一页题按年份计数，标签太大（题数超过一页）的考点不进热力图", async () => {
    const calls: string[] = [];
    const request = (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const topic = new URL(`http://x${url}`).searchParams.get("topic");
      const questions =
        topic === "极限"
          ? [
              { year: 2016 },
              { year: 2016 },
              { year: 2018 },
            ]
          : [];
      return Promise.resolve(new Response(JSON.stringify({ questions, total: questions.length })));
    };
    const rows = await fetchHeatmap(
      "math2",
      [
        { key: "极限", questions: 3, score: 3, choice: 3, text: 0 },
        { key: "数学二", questions: 247, score: 150, choice: 200, text: 47 },
      ],
      undefined,
      request,
    );
    expect(rows).toEqual([{ topic: "极限", total: 3, byYear: { 2016: 2, 2018: 1 } }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("subject=math2");
    expect(decodeURIComponent(calls[0])).toContain("topic=极限");
  });

  it("限定年份范围时裁剪热力图的列，裁完没有的考点整行去掉", async () => {
    const request = (input: RequestInfo | URL) => {
      const topic = new URL(`http://x${String(input)}`).searchParams.get("topic");
      const questions =
        topic === "极限" ? [{ year: 2016 }, { year: 2018 }, { year: 2020 }] : [{ year: 2016 }];
      return Promise.resolve(new Response(JSON.stringify({ questions, total: questions.length })));
    };
    const group = (key: string) => ({ key, questions: 1, score: 1, choice: 1, text: 0 });
    const rows = await fetchHeatmap("math2", [group("极限"), group("旧考点")], undefined, request, {
      since: 2018,
      until: 2020,
    });
    expect(rows).toEqual([{ topic: "极限", total: 2, byYear: { 2018: 1, 2020: 1 } }]);
  });

  it("一题都没有的考点不出空行", async () => {
    const { request } = respond({ questions: [], total: 0 });
    expect(
      await fetchHeatmap("math2", [{ key: "极限", questions: 1, score: 1, choice: 1, text: 0 }], undefined, request),
    ).toEqual([]);
  });
});
