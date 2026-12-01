import { describe, expect, it } from "vitest";

import type { BankQuestion } from "./bank";
import {
  type GradeResult,
  annotationBoxes,
  gradeAnswer,
  gradeDiscussionPrompt,
  plainComments,
  referenceText,
  scorePercent,
} from "./bankGrade";

const question: BankQuestion = {
  id: "politics-2024-34",
  paper_id: "politics-2024",
  section_id: "s",
  subject: "politics",
  year: 2024,
  number: 34,
  kind: "analysis",
  score: 10,
  stem: "结合材料，说明为什么……",
  options: [],
  images: [],
  tags: [],
  topic: "矛盾论",
  verify: "ok",
  retired: false,
};

const result: GradeResult = {
  attempt_id: "a1",
  question_id: question.id,
  score: 6.5,
  max_score: 10,
  correct: true,
  evidence: "direct",
  concept: "矛盾论",
  steps: [
    { title: "写出矛盾的普遍性", score: 3, max: 3, verdict: "hit", comment: "写到了" },
    { title: "结合材料", score: 2, max: 4, verdict: "partial", comment: "只抄了材料" },
    { title: "结论", score: 0, max: 3, verdict: "miss", comment: "" },
  ],
  comments: [
    { text: "这里没点原理", x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
    { text: "字迹清楚", x: 1.4, y: -0.2, w: 0.4, h: 0.4 },
    { text: "整段建议" },
  ],
  errors: [{ type: "concept", evidence: "把同一性写成了特殊性" }],
  summary: "命中 2 个采分点",
  rubric: { steps: [{ title: "a", max: 3, criteria: "b" }], total: 10 },
  answer: { text: "参考答案原文" },
  explanation: null,
  solution: null,
  image_path: "answers/a1.jpg",
};

function respond(body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return Promise.resolve(Response.json(body));
  };
  return { request, calls };
}

describe("批改接口", () => {
  it("提交文字、图片和 viewed_answer，mode 是 practice", async () => {
    const { request, calls } = respond(result);
    const graded = await gradeAnswer(
      {
        question_id: question.id,
        attempt_id: "a1",
        text: "我的答案",
        image: "data:image/png;base64,AAA",
        viewed_answer: true,
      },
      undefined,
      request,
    );
    expect(graded.score).toBe(6.5);
    expect(calls[0].url).toBe("/bank/grade");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      question_id: question.id,
      attempt_id: "a1",
      text: "我的答案",
      image: "data:image/png;base64,AAA",
      viewed_answer: true,
      mode: "practice",
    });
  });
});

describe("批注与展示", () => {
  it("只有四个坐标齐全的批注才画框，越界的夹回图片内", () => {
    const boxes = annotationBoxes(result.comments);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toEqual({ left: 0.1, top: 0.2, width: 0.3, height: 0.1, text: "这里没点原理" });
    expect(boxes[1]).toEqual({ left: 1, top: 0, width: 0, height: 0.4, text: "字迹清楚" });
    expect(plainComments(result.comments).map((comment) => comment.text)).toEqual(["整段建议"]);
  });

  it("参考答案是字母或文字", () => {
    expect(referenceText({ answer: { choices: [0, 2] } })).toBe("AC");
    expect(referenceText({ answer: { text: " 原文 " } })).toBe("原文");
    expect(referenceText({ answer: {} })).toBe("");
  });

  it("得分率按满分算", () => {
    expect(scorePercent(6.5, 10)).toBe(65);
    expect(scorePercent(1, 0)).toBe(0);
  });

  it("问 AI 的提问带题干、我的作答、采分点和错因", () => {
    const prompt = gradeDiscussionPrompt(question, "我的答案", result);
    expect(prompt).toContain(question.stem);
    expect(prompt).toContain("我的答案");
    expect(prompt).toContain("矛盾论");
    expect(prompt).toContain("写出矛盾的普遍性（3/3，命中）");
    expect(prompt).toContain("只抄了材料");
    expect(prompt).toContain("概念：把同一性写成了特殊性");
    expect(prompt).toContain("命中 2 个采分点");
  });

  it("只交了图片时提问里写明这一点", () => {
    expect(gradeDiscussionPrompt(question, "   ", result)).toContain("（只交了图片）");
  });
});
