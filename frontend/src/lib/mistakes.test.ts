import { describe, expect, it } from "vitest";

import {
  type Mistake,
  answerMistake,
  deleteMistake,
  fetchMistakes,
  findQuestionId,
  isTextMistake,
  mistakePrompt,
  textOf,
} from "./mistakes";

function respond(body: BodyInit | null = null, init?: ResponseInit) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, requestInit?: RequestInit) => {
    calls.push({ url: String(input), init: requestInit });
    return Promise.resolve(new Response(body, init));
  };
  return { request, calls };
}

const mistake: Mistake = {
  id: "call_1",
  concept: "极限",
  question: "求 $\\lim_{x\\to0}\\frac{\\sin x}{x}$",
  options: ["0", "1", "不存在"],
  answer: 1,
  choice: 0,
  explanation: "重要极限",
  at: "2026-12-01T08:00:00+00:00",
  resolved_at: null,
};

describe("错题本接口", () => {
  it("读取列表", async () => {
    const { request, calls } = respond(JSON.stringify({ mistakes: [mistake], open_total: 1 }));
    expect((await fetchMistakes(undefined, request)).open_total).toBe(1);
    expect(calls[0].url).toBe("/learning/mistakes");
  });

  it("作答带耗时，返回服务端判的对错；没有耗时就不带这个字段", async () => {
    const { request, calls } = respond(JSON.stringify({ correct: true }));
    expect(await answerMistake("call_1", 1, 4200, request)).toBe(true);
    await answerMistake("call_1", 2, undefined, request);
    expect(calls[0].url).toBe("/learning/mistakes/call_1/answer");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ choice: 1, elapsed_ms: 4200 });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ choice: 2 });
  });

  it("删除用 DELETE，失败抛出后端原因", async () => {
    const ok = respond(null, { status: 204 });
    await deleteMistake("call_1", ok.request);
    expect(ok.calls[0].init?.method).toBe("DELETE");

    const missing = respond(JSON.stringify({ detail: "没有这道题" }), { status: 404 });
    await expect(deleteMistake("x", missing.request)).rejects.toThrow("没有这道题");
  });

  it("问 AI 的提问带题干、选项、所选和正确答案", () => {
    const prompt = mistakePrompt(mistake);
    expect(prompt).toContain(mistake.question);
    expect(prompt).toContain("A. 0\nB. 1\nC. 不存在");
    expect(prompt).toContain("我选的是 A，正确答案是 B");
  });
});

const textMistake: Mistake = {
  id: "grade:a1",
  concept: "矛盾论",
  question: "结合材料，说明为什么……",
  options: [],
  answer: { text: "参考答案原文" },
  choice: { text: "我的作答文字" },
  explanation: "批改总结：缺结合材料。",
  at: "2026-12-02T08:00:00+00:00",
  resolved_at: null,
};

describe("主观题错题", () => {
  it("没有选项、答案是文本时按主观题处理", () => {
    expect(isTextMistake(textMistake)).toBe(true);
    expect(isTextMistake(mistake)).toBe(false);
    expect(textOf(textMistake.answer)).toBe("参考答案原文");
    expect(textOf(mistake.answer)).toBe("");
  });

  it("问 AI 的提问换成我的答案与参考答案", () => {
    const prompt = mistakePrompt(textMistake);
    expect(prompt).toContain(textMistake.question);
    expect(prompt).toContain("我的答案：我的作答文字");
    expect(prompt).toContain("参考答案：参考答案原文");
    expect(prompt).toContain("按采分点");
  });

  it("按题干开头在题库里找回题目 id，优先完整匹配", async () => {
    const { request, calls } = respond(
      JSON.stringify({
        questions: [
          { id: "other", stem: "结合材料，说明为什么……的另一版" },
          { id: "politics-2024-34", stem: "结合材料，说明为什么……" },
        ],
      }),
    );
    expect(await findQuestionId(textMistake.question, request)).toBe("politics-2024-34");
    expect(decodeURIComponent(calls[0].url)).toContain("q=结合材料，说明为什么");
  });

  it("找不到题时返回 undefined", async () => {
    const { request } = respond(JSON.stringify({ questions: [] }));
    expect(await findQuestionId(textMistake.question, request)).toBeUndefined();
  });
});
