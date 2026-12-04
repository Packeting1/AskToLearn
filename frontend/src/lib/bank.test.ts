import { describe, expect, it, vi } from "vitest";

import {
  type Attempt,
  type BankQuestion,
  type Page,
  askText,
  assetPathsIn,
  blankLabel,
  drawQuestion,
  extraImages,
  fetchPaper,
  fetchPapers,
  fetchMarks,
  fetchQuestion,
  fetchQuestions,
  isChoice,
  isGrouped,
  isMultiple,
  kindLabel,
  letters,
  loadPage,
  markBlanks,
  matchedLabel,
  pageImagePaths,
  pageMark,
  pagesOf,
  questionNote,
  questionTitle,
  recommendQuestions,
  searchBank,
  setMark,
  submitAttempt,
  suggestedMinutes,
  verifyLabel,
} from "./bank";

function respond(body: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { request, calls };
}

const question: BankQuestion = {
  id: "politics-2018-20",
  paper_id: "politics-2018",
  section_id: "politics-2018-s1",
  subject: "politics",
  year: 2018,
  number: 20,
  kind: "multiple",
  score: 2,
  stem: "与第二次世界大战之前的资本主义相比，当代资本主义生产关系发生了许多变化（ ）",
  options: ["A 选项", "B 选项", "C 选项", "D 选项"],
  images: [],
  tags: ["当代资本主义新变化", "马原", "政治"],
  topic: "当代资本主义新变化",
  verify: "single_source",
  retired: false,
};

describe("题型与文案", () => {
  it("选择题、成组的大题、多选各按题型判断", () => {
    expect(isChoice("single")).toBe(true);
    expect(isChoice("cloze")).toBe(true);
    expect(isChoice("fill")).toBe(false);
    expect(isGrouped("reading")).toBe(true);
    expect(isGrouped("comprehensive")).toBe(false);
    expect(isMultiple("multiple")).toBe(true);
    expect(isMultiple("single")).toBe(false);
  });

  it("这一页的题图去重：题干内嵌、附加图、材料图都算", () => {
    const withImage = {
      ...question,
      stem: "看图 /bank/assets/cs408/2016/1.png 再答",
      images: ["cs408/2016/1.png", "cs408/2016/2.png"],
    };
    expect(
      pageImagePaths({
        section: {
          id: "s",
          idx: 1,
          title: "",
          kind: "single",
          score: null,
          material: "材料 /bank/assets/cs408/2016/3.png",
          instructions: null,
          questions: [withImage],
        },
        questions: [withImage],
      }),
    ).toEqual(["cs408/2016/3.png", "cs408/2016/1.png", "cs408/2016/2.png"]);
  });

  it("建议用时按题型和分值给保守估计，作文最久、选择题最短", () => {
    expect(suggestedMinutes({ kind: "single", score: 1 })).toBe(2);
    expect(suggestedMinutes({ kind: "multiple", score: 2 })).toBe(3);
    expect(suggestedMinutes({ kind: "reading", score: 2 })).toBe(10);
    expect(suggestedMinutes({ kind: "writing_b", score: 20 })).toBe(35);
    expect(suggestedMinutes({ kind: "solution", score: 10 })).toBe(12);
    expect(suggestedMinutes({ kind: "solution", score: null })).toBe(8);
  });

  it("科目名、题型名、题目来源和参考答案状态都有中文说法", () => {
    expect(questionTitle(question)).toBe("2018 政治 第 20 题");
    expect(kindLabel("english2", "part_b")).toBe("Part B");
    expect(kindLabel("math2", "unknown")).toBe("unknown");
    expect(verifyLabel("ok")).toBe("参考答案");
    expect(verifyLabel("single_source")).toBe("单一来源");
    expect(verifyLabel("missing_answer")).toBe("待校对");
    expect(letters([0, 2])).toBe("AC");
  });

  it("完形和 Part B 的 {{n}} 标成空位，小题用「第 n 空 / 第 n 题」", () => {
    expect(markBlanks("respond better than, {{2}} , a sibling")).toBe("respond better than, **【2】** , a sibling");
    expect(blankLabel({ kind: "cloze", number: 3 })).toBe("第 3 空");
    expect(blankLabel({ kind: "part_b", number: 41 })).toBe("第 41 题");
  });
});

describe("配图地址", () => {
  it("题干里的 /bank/assets/ 地址单独列出来，images 里重复的不重复显示", () => {
    const stem = "如图![](/bank/assets/math2/2016/a.png) 与 ![](/bank/assets/math2/2016/b.png)";
    expect(assetPathsIn(stem)).toEqual(["math2/2016/a.png", "math2/2016/b.png"]);
    expect(extraImages({ stem, images: ["math2/2016/a.png", "cs408/2017/2017-08-1.png"] })).toEqual([
      "cs408/2017/2017-08-1.png",
    ]);
    expect(extraImages({ stem: "没有图", images: [] })).toEqual([]);
  });
});

describe("接口参数", () => {
  it("筛选条件拼成查询串，空值不发", async () => {
    const { request, calls } = respond({ questions: [], total: 0 });
    await fetchQuestions({ subject: "english2", year: 2020, kind: "cloze", limit: 20, offset: 40 }, undefined, request);
    expect(calls[0].url).toBe("/bank/questions?subject=english2&year=2020&kind=cloze&limit=20&offset=40");

    await fetchQuestions({}, undefined, request);
    expect(calls[1].url).toBe("/bank/questions");
  });

  it("考点里的空格和中文会转义", async () => {
    const { request, calls } = respond({ questions: [], total: 0 });
    await fetchQuestions({ topic: "极限与连续" }, undefined, request);
    expect(calls[0].url).toBe(`/bank/questions?topic=${encodeURIComponent("极限与连续")}`);
  });

  it("后端说没有这道题时抛出人话", async () => {
    const { request } = respond({ detail: "没有这道题" }, 404);
    await expect(fetchQuestion("x", undefined, request)).rejects.toThrow("没有这道题");
  });

  it("作答时带 mode=practice，选择和文本都原样交给后端", async () => {
    const { request, calls } = respond({ correct: true, answer: { choices: [1] }, explanation: null, solution: null, concept: "极限" });
    const result = await submitAttempt(
      { question_id: question.id, attempt_id: "abc", choice: [0, 2], elapsed_ms: 900 },
      request,
    );
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      question_id: question.id,
      attempt_id: "abc",
      choice: [0, 2],
      elapsed_ms: 900,
      mode: "practice",
    });
    expect(result.correct).toBe(true);
  });

  it("试卷列表、试卷详情和单题各走自己的路径", async () => {
    const papers = respond({ papers: [] });
    await fetchPapers("cs408", undefined, papers.request);
    const detail = respond({ paper: { id: "politics-2018" }, sections: [] });
    await fetchPaper("politics-2018", undefined, detail.request);
    const single = respond({ question, section: {} });
    await fetchQuestion(question.id, undefined, single.request);
    expect([papers.calls[0].url, detail.calls[0].url, single.calls[0].url]).toEqual([
      "/bank/papers?subject=cs408",
      "/bank/papers/politics-2018",
      "/bank/questions/politics-2018-20",
    ]);
  });
});

describe("抽题与整页", () => {
  it("随机抽题：先取总数，再在范围内随机一条", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const calls: string[] = [];
    const request = (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const body = url.includes("offset=0")
        ? { questions: [question], total: 5 }
        : { questions: [{ ...question, id: "picked" }], total: 5 };
      return Promise.resolve(new Response(JSON.stringify(body)));
    };
    expect(await drawQuestion({ subject: "politics" }, undefined, request)).toMatchObject({ id: "picked" });
    expect(calls).toEqual([
      "/bank/questions?subject=politics&limit=1&offset=0",
      "/bank/questions?subject=politics&limit=1&offset=2",
    ]);
    vi.restoreAllMocks();
  });

  it("题库里没有符合条件的题就是 undefined，不会多问一次", async () => {
    const { request, calls } = respond({ questions: [], total: 0 });
    expect(await drawQuestion({ subject: "politics" }, undefined, request)).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  it("成组的大题取整份试卷的这一节，其余只取单题", async () => {
    const cloze: BankQuestion = { ...question, kind: "cloze", section_id: "english2-2020-s1" };
    const section = { id: "english2-2020-s1", idx: 1, title: "完形", kind: "cloze", score: 10, material: "a {{1}} b", instructions: null, questions: [cloze] };
    const detail = { paper: { id: "politics-2018" }, sections: [section] };
    const request = (input: RequestInfo | URL) =>
      Promise.resolve(new Response(JSON.stringify(String(input).includes("/papers/") ? detail : { question: cloze, section })));
    const page = await loadPage(cloze, undefined, request);
    expect(page.questions).toHaveLength(1);
    expect(page.section.material).toBe("a {{1}} b");
  });

  it("试卷拆成页：成组的一页，其余每题一页，作废的题不出现", () => {
    const single: BankQuestion = { ...question, kind: "single", id: "p-1", number: 1 };
    const retired: BankQuestion = { ...question, kind: "single", id: "p-2", number: 2, retired: true };
    const cloze: BankQuestion = { ...question, kind: "cloze", id: "p-21", number: 21 };
    const pages = pagesOf({
      paper: { id: "p", subject: "politics", year: 2018, title: "2018 政治", score_total: 100, duration_min: 180, questions: 3 },
      sections: [
        { id: "s1", idx: 1, title: "单选", kind: "single", score: null, material: null, instructions: null, questions: [single, retired] },
        { id: "s2", idx: 2, title: "完形", kind: "cloze", score: 10, material: "…", instructions: null, questions: [cloze] },
      ],
    });
    expect(pages.map((page) => page.questions.map((item) => item.id))).toEqual([["p-1"], ["p-21"]]);
  });
});

describe("语义检索", () => {
  it("查询带科目和条数，来源标签说清是怎么命中的", async () => {
    const { request, calls } = respond({ results: [], total: 0, semantic: true });

    const result = await searchBank({ q: "求极限", subject: "math2", limit: 5 }, undefined, request);

    expect(calls[0].url).toBe(`/bank/search?q=${encodeURIComponent("求极限")}&subject=math2&limit=5`);
    expect(result.semantic).toBe(true);
    expect(matchedLabel("both")).toBe("关键词 + 语义");
    expect(matchedLabel("semantic")).toBe("语义");
    expect(matchedLabel("keyword")).toBe("关键词");
  });

  it("没配嵌入时后端说 semantic 是 false", async () => {
    const { request } = respond({ results: [{ question, score: 0.01, matched: "keyword" }], total: 1, semantic: false });

    const result = await searchBank({ q: "极限" }, undefined, request);

    expect(result.results[0].matched).toBe("keyword");
    expect(result.semantic).toBe(false);
  });
});

describe("拼给 AI 的提问", () => {
  const results: Record<string, Attempt> = {};

  it("单题：带上题干、选项、我的作答和参考答案", () => {
    const page: Page = {
      section: { id: "s", idx: 1, title: "单选", kind: "single", score: null, material: null, instructions: null, questions: [question] },
      questions: [question],
    };
    const note = questionNote(page, { [question.id]: [0, 2] }, {
      [question.id]: { correct: false, answer: { choices: [0, 1] }, explanation: null, solution: null, concept: "x" },
    });
    expect(note).toContain("2018 政治 第 20 题");
    expect(note).toContain("A. A 选项");
    expect(note).toContain("我的作答：AC");
    expect(note).toContain("参考答案：AB");
    expect(askText(page, { [question.id]: [0] }, results)).toContain("帮我讲一讲这道真题（2018 政治 第 20 题）");
  });

  it("成组的大题：逐题写我的选择和参考答案，材料一起带上", () => {
    const first: BankQuestion = { ...question, kind: "cloze", id: "e-1", number: 1 };
    const second: BankQuestion = { ...question, kind: "cloze", id: "e-2", number: 2 };
    const page: Page = {
      section: { id: "s", idx: 1, title: "Section I Use of English", kind: "cloze", score: 10, material: "text {{1}} {{2}}", instructions: null, questions: [first, second] },
      questions: [first, second],
    };
    const note = questionNote(page, { "e-1": [2] }, {
      "e-2": { correct: true, answer: { choices: [1] }, explanation: null, solution: null, concept: "完形" },
    });
    expect(note).toContain("2018 政治 · Section I Use of English");
    expect(note).toContain("text {{1}} {{2}}");
    expect(note).toContain("第 1 题：我选 C");
    expect(note).toContain("第 2 题：未答，参考答案 B");
    expect(askText(page, {}, results)).toContain("这组真题");
  });
});

describe("题目标记与推荐接口", () => {
  it("只读标记不进缓存：每次都是新请求，题目的 mark 条件进查询串", async () => {
    const { request, calls } = respond({ marks: [{ question_id: "q1", kind: "unsure", note: null }] });

    expect(await fetchMarks({}, undefined, request)).toHaveLength(1);
    expect(await fetchMarks({ kind: "star", subject: "math2" }, undefined, request)).toHaveLength(1);
    expect(calls[1].url).toBe("/bank/marks?kind=star&subject=math2");

    await fetchQuestions({ subject: "math2", mark: "unsure" }, undefined, request);
    expect(calls[2].url).toBe("/bank/questions?subject=math2&mark=unsure");
  });

  it("PUT 一个标记；kind 为 null 是清除", async () => {
    const { request, calls } = respond({ question_id: "q1", kind: null, note: null });

    await setMark("q1", "star", request);
    await setMark("q1", null, request);

    expect(calls[0].url).toBe("/bank/marks/q1");
    expect(calls[0].init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ kind: "star" });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ kind: null });
  });

  it("题号上的小标记按「不确定 > 收藏 > 做过」只显示一种", () => {
    expect(pageMark(false, ["star"])).toBe("is-starred");
    expect(pageMark(true, [undefined])).toBe("is-done");
    expect(pageMark(true, ["star", "unsure"])).toBe("is-unsure");
    expect(pageMark(false, [undefined, undefined])).toBeUndefined();
  });

  it("推荐带上科目、条数和要排掉的题", async () => {
    const { request, calls } = respond({ questions: [question], topics: ["极限"], fallback: false });

    const result = await recommendQuestions(
      { subject: "politics", limit: 2, exclude: ["q1", "q2"] },
      undefined,
      request,
    );

    expect(result.topics).toEqual(["极限"]);
    expect(calls[0].url).toBe("/bank/recommend?subject=politics&limit=2&exclude=q1&exclude=q2");
  });
});
