import { describe, expect, it } from "vitest";

import {
  type SurveyQuestion,
  type SurveyView,
  cleanAnswer,
  isAnswered,
  progressOf,
  sectionOf,
  shouldAutoOpen,
  statusLabel,
  subjectOfOption,
  surveySubjects,
} from "./survey";

const question = (over: Partial<SurveyQuestion>): SurveyQuestion => ({
  id: "q",
  text: "题",
  kind: "scale",
  ...over,
});

const view = (over: Partial<SurveyView> = {}): SurveyView => ({
  status: "partial",
  updated_at: null,
  sections: [
    {
      id: "basics",
      title: "基本情况",
      kind: "basics",
      subject: null,
      source: "static",
      questions: [
        question({ id: "basics-goal", kind: "text" }),
        question({
          id: "basics-subjects",
          kind: "multi",
          options: ["数学二", "英语二", "政治", "408（计算机学科专业基础）"],
        }),
      ],
    },
    {
      id: "math2",
      title: "数学二各章掌握程度",
      kind: "subject",
      subject: "数学二",
      source: "static",
      questions: [question({ id: "math2-极限", topic: "极限" })],
    },
  ],
  answers: {},
  ...over,
});

describe("问卷答案的收拾", () => {
  it("scale 只收 0–4，再点一次是清掉", () => {
    const field = question({ kind: "scale" });
    expect(cleanAnswer(field, 0)).toBe(0);
    expect(cleanAnswer(field, 4)).toBe(4);
    expect(cleanAnswer(field, 5)).toBeUndefined();
    expect(cleanAnswer(field, 1.5)).toBeUndefined();
    expect(cleanAnswer(field, true)).toBeUndefined();
    expect(cleanAnswer(field, null)).toBeNull();
  });

  it("single 是选项下标，multi 去重排序、全不选等于清掉", () => {
    const single = question({ kind: "single", options: ["A", "B"] });
    expect(cleanAnswer(single, 1)).toBe(1);
    expect(cleanAnswer(single, 2)).toBeUndefined();
    const multi = question({ kind: "multi", options: ["A", "B", "C"] });
    expect(cleanAnswer(multi, [2, 0, 2])).toEqual([0, 2]);
    expect(cleanAnswer(multi, [])).toBeNull();
    expect(cleanAnswer(multi, [3])).toBeUndefined();
    expect(cleanAnswer(multi, 1)).toBeUndefined();
  });

  it("text 去空白、限 200 字，空串等于清掉", () => {
    const field = question({ kind: "text" });
    expect(cleanAnswer(field, "  清华 计算机 ")).toBe("清华 计算机");
    expect(cleanAnswer(field, "   ")).toBeNull();
    expect(cleanAnswer(field, "字".repeat(201))).toBeUndefined();
    expect(cleanAnswer(field, 42)).toBeUndefined();
  });

  it("date 只收 YYYY-MM-DD", () => {
    const field = question({ kind: "date" });
    expect(cleanAnswer(field, "2026-12-20")).toBe("2026-12-20");
    expect(cleanAnswer(field, "2026-12")).toBeUndefined();
    expect(cleanAnswer(field, "")).toBeUndefined();
  });

  it("isAnswered 把空串、空数组当作没答", () => {
    expect(isAnswered(0)).toBe(true);
    expect(isAnswered("")).toBe(false);
    expect(isAnswered([])).toBe(false);
    expect(isAnswered(null)).toBe(false);
    expect(isAnswered("数学二")).toBe(true);
  });
});

describe("问卷的分节和进度", () => {
  it("进度按回答过的题数算", () => {
    expect(progressOf(view())).toEqual({ answered: 0, total: 3 });
    expect(progressOf(view({ answers: { "basics-goal": "清华", "math2-极限": 2 } }))).toEqual({
      answered: 2,
      total: 3,
    });
  });

  it("参考试卷里的科目文字换成科目名", () => {
    expect(subjectOfOption("数学二")).toBe("数学二");
    expect(subjectOfOption("408（计算机学科专业基础）")).toBe("408");
    expect(subjectOfOption("基础数学")).toBe("基础数学");
    expect(subjectOfOption("化学")).toBeUndefined();
  });

  it("第二步的卡片：先报考的科目，再已生成的，最后补一张基础数学", () => {
    const survey = view({
      answers: { "basics-subjects": [3] },
      sections: [
        ...view().sections,
        {
          id: "eng2",
          title: "英语二各题型掌握程度",
          kind: "subject",
          subject: "英语二",
          source: "ai",
          questions: [],
        },
      ],
    });
    expect(surveySubjects(survey)).toEqual(["408", "数学二", "英语二", "基础数学"]);
    expect(sectionOf(survey, "英语二")?.title).toBe("英语二各题型掌握程度");
    expect(sectionOf(survey, "政治")).toBeUndefined();
  });

  it("状态文字和首启条件", () => {
    expect(statusLabel(undefined)).toBe("不可用");
    expect(statusLabel("none")).toBe("还没填");
    expect(statusLabel("partial")).toBe("填了一部分");
    expect(statusLabel("done")).toBe("已完成");
    expect(shouldAutoOpen(true, "none", false)).toBe(true);
    expect(shouldAutoOpen(true, "none", true)).toBe(false);
    expect(shouldAutoOpen(true, "partial", false)).toBe(false);
    expect(shouldAutoOpen(true, "done", false)).toBe(false);
    expect(shouldAutoOpen(true, undefined, false)).toBe(false);
    expect(shouldAutoOpen(false, "none", false)).toBe(false);
  });
});
