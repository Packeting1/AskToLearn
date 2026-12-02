import { describe, expect, it } from "vitest";

import type { BankQuestion, BankSection } from "./bank";
import {
  type Exam,
  type ExamAnswer,
  type ExamDetail,
  answerLabel,
  blueprintSummary,
  deleteExam,
  examKindLabel,
  examPages,
  examStatusLabel,
  fetchExam,
  formatRemaining,
  formatSpent,
  gradeExam,
  hasAnswer,
  mistakeAnswerLabel,
  paperOptions,
  saveExamAnswer,
  submitExam,
  unansweredCount,
} from "./bankExam";

function clause(extra: Partial<BankQuestion> = {}): BankQuestion {
  return {
    id: "q1",
    paper_id: "p",
    section_id: "s",
    subject: "politics",
    year: 2024,
    number: 1,
    kind: "single",
    score: 1,
    stem: "题干",
    options: ["A", "B"],
    images: [],
    tags: [],
    topic: "考点",
    verify: "ok",
    retired: false,
    ...extra,
  };
}

function section(questions: BankQuestion[], extra: Partial<BankSection> = {}): BankSection {
  return {
    id: "s",
    idx: 1,
    title: "一、单选",
    kind: "single",
    score: 2,
    material: null,
    instructions: null,
    questions,
    ...extra,
  };
}

const exam: Exam = {
  id: "e1",
  title: "2024 政治（模拟考）",
  subject: "politics",
  kind: "real",
  status: "in_progress",
  duration_min: 180,
  total_score: 100,
  score: null,
  questions: 2,
  paper_ids: ["politics-2024"],
  blueprint: {},
  started_at: "2026-12-02T00:00:00+00:00",
  submitted_at: null,
  graded_at: null,
  created_at: "2026-12-02T00:00:00+00:00",
  remaining_seconds: 5400,
  late: false,
};

function detail(answers: ExamAnswer[] = []): ExamDetail {
  return {
    exam,
    sections: [
      section([clause({ id: "q2", number: 2 }), clause({ id: "q1", number: 1 })]),
      section([clause({ id: "q3", number: 3, retired: true, kind: "analysis" })], { id: "s2" }),
    ],
    answers,
  };
}

function respond(body: unknown, init?: ResponseInit) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, requestInit?: RequestInit) => {
    calls.push({ url: String(input), init: requestInit });
    return Promise.resolve(Response.json(body, init));
  };
  return { request, calls };
}

describe("考场的时间显示", () => {
  it("一小时以上带小时，最后小于一分钟也补零，超时是负数", () => {
    expect(formatRemaining(5400)).toBe("1:30:00");
    expect(formatRemaining(300)).toBe("5:00");
    expect(formatRemaining(59)).toBe("0:59");
    expect(formatRemaining(0)).toBe("0:00");
    expect(formatRemaining(-12)).toBe("-0:12");
    expect(formatRemaining(3599.6)).toBe("59:59");
  });

  it("每题用时按人类读法写", () => {
    expect(formatSpent(42_000)).toBe("42 秒");
    expect(formatSpent(120_000)).toBe("2 分");
    expect(formatSpent(90_000)).toBe("1 分 30 秒");
    expect(formatSpent(null)).toBe("未计");
  });
});

describe("考场的题与作答", () => {
  it("按题号摊平，作废题不进考场", () => {
    const pages = examPages(detail());
    expect(pages.map((page) => page.question.number)).toEqual([1, 2]);
    expect(pages.every((page) => page.section.id === "s")).toBe(true);
  });

  it("选项、文字和图片都算作答", () => {
    expect(hasAnswer(undefined)).toBe(false);
    expect(hasAnswer({ question_id: "q", choice: [], text: null, image_path: null, elapsed_ms: null })).toBe(false);
    expect(hasAnswer({ question_id: "q", choice: 1, text: null, image_path: null, elapsed_ms: null })).toBe(true);
    expect(hasAnswer({ question_id: "q", choice: null, text: "  ", image_path: null, elapsed_ms: null })).toBe(false);
    expect(hasAnswer({ question_id: "q", choice: null, text: "答", image_path: null, elapsed_ms: null })).toBe(true);
    expect(
      hasAnswer({ question_id: "q", choice: null, text: null, image_path: "answers/a.jpg", elapsed_ms: null }),
    ).toBe(true);
  });

  it("未答统计按题算", () => {
    const pages = examPages(detail());
    const answers: Record<string, ExamAnswer> = {
      q1: { question_id: "q1", choice: 1, text: null, image_path: null, elapsed_ms: null },
    };
    expect(unansweredCount(pages, answers)).toBe(1);
  });

  it("作答摘要给字母或题面文字", () => {
    expect(answerLabel(undefined)).toBe("未答");
    expect(
      answerLabel({ question_id: "q", choice: [0, 2], text: null, image_path: null, elapsed_ms: null }),
    ).toBe("AC");
    expect(
      answerLabel({
        question_id: "q",
        choice: null,
        text: "一段很长的作答，".repeat(6),
        image_path: null,
        elapsed_ms: null,
      }),
    ).toMatch(/^一段很长的作答，.*…$/);
    expect(
      answerLabel({ question_id: "q", choice: null, text: null, image_path: "a.jpg", elapsed_ms: null }),
    ).toBe("图片作答");
  });

  it("试卷历史里的整卷按年份新的在前", () => {
    const options = paperOptions([
      { id: "a", year: 2020, title: "2020 政治" },
      { id: "b", year: 2024, title: "2024 政治" },
    ]);
    expect(options[0]).toEqual({ label: "2024 · 2024 政治", value: "b" });
  });
});

describe("文案", () => {
  it("状态和卷种", () => {
    expect(examStatusLabel("in_progress")).toBe("未交卷");
    expect(examStatusLabel("submitted")).toBe("待批改");
    expect(examStatusLabel("graded")).toBe("已批改");
    expect(examKindLabel("real")).toBe("整卷真题");
    expect(examKindLabel("simulated")).toBe("仿真卷");
  });

  it("组卷说明写清结构、考点和不编题", () => {
    const text = blueprintSummary(
      { source_year: 2024, questions: 38, score_total: 100, topics: { a: 3, b: 2 } },
      "politics",
    );
    expect(text).toContain("按 2024 年卷面结构");
    expect(text).toContain("38 题");
    expect(text).toContain("2 个考点");
    expect(text).toContain("不编题");
    expect(blueprintSummary({}, "politics")).toContain("政治");
  });

  it("错题的正确答案按选择题或文本显示", () => {
    expect(
      mistakeAnswerLabel({
        question_id: "q",
        number: 1,
        kind: "single",
        topic: "t",
        stem: "",
        options: ["A", "B"],
        images: [],
        choice: null,
        answer: { choices: [1] },
        explanation: null,
        solution: null,
        score: 0,
        max_score: 1,
      }),
    ).toBe("B");
    expect(
      mistakeAnswerLabel({
        question_id: "q",
        number: 1,
        kind: "analysis",
        topic: "t",
        stem: "",
        options: [],
        images: [],
        choice: null,
        answer: { text: "参考答案" },
        explanation: null,
        solution: null,
        score: 0,
        max_score: 10,
      }),
    ).toBe("参考答案");
  });
});

describe("考试接口", () => {
  it("取考试详情、保存作答、交卷", async () => {
    const { request, calls } = respond({ exam, sections: [], answers: [] });
    expect((await fetchExam("e1", undefined, request)).exam.id).toBe("e1");
    expect(calls[0].url).toBe("/bank/exams/e1");

    const saved = respond({ question_id: "q1", choice: 2, text: null, image_path: null, elapsed_ms: 900 });
    await saveExamAnswer("e1", { question_id: "q1", choice: 2, elapsed_ms: 900 }, saved.request);
    expect(saved.calls[0].url).toBe("/bank/exams/e1/answers");
    expect(saved.calls[0].init?.method).toBe("PUT");
    expect(JSON.parse(String(saved.calls[0].init?.body))).toEqual({
      question_id: "q1",
      choice: 2,
      elapsed_ms: 900,
    });

    const submitted = respond({ exam, pending: [], unscored: [], late: false });
    await submitExam("e1", undefined, submitted.request);
    expect(submitted.calls[0].url).toBe("/bank/exams/e1/submit");
    expect(submitted.calls[0].init?.method).toBe("POST");
  });

  it("逐题批改一直到没有剩余，并把进度交出去", async () => {
    const bodies = [
      { exam, graded: { question_id: "q1", number: 34, score: 4, max_score: 10, correct: false, summary: "s" }, pending: [], remaining: 1 },
      { exam, graded: { question_id: "q2", number: 35, score: 8, max_score: 10, correct: true, summary: "s" }, pending: [], remaining: 0 },
    ];
    const seen: number[] = [];
    const request = () => Promise.resolve(Response.json(bodies.shift()));
    const graded = await gradeExam("e1", (progress) => seen.push(progress.remaining), undefined, request);
    expect(graded.id).toBe("e1");
    expect(seen).toEqual([1, 0]);
  });

  it("服务端说还有剩但没批出结果时停下来，不空转", async () => {
    let count = 0;
    const request = () => {
      count += 1;
      return Promise.resolve(Response.json({ exam, graded: null, pending: [], remaining: 1 }));
    };
    await gradeExam("e1", undefined, undefined, request);
    expect(count).toBe(1);
  });

  it("删除用 DELETE", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const request = (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return Promise.resolve(new Response(null, { status: 204 }));
    };
    await deleteExam("e1", request);
    expect(calls[0].init?.method).toBe("DELETE");
    expect(calls[0].url).toBe("/bank/exams/e1");
  });
});
