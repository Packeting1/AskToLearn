import { describe, expect, it } from "vitest";

import { NO_CAPABILITIES } from "./api";
import {
  type Concept,
  BANK_PROMPT,
  accuracyPercent,
  addNote,
  clearNotes,
  deleteConcept,
  deleteNote,
  dueLabel,
  dueTotal,
  fetchLearning,
  fetchNotes,
  profileCard,
  reviewPrompt,
  saveProfile,
  starters,
  updateNote,
} from "./learning";

function respond(body: BodyInit | null = null, init?: ResponseInit) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, requestInit?: RequestInit) => {
    calls.push({ url: String(input), init: requestInit });
    return Promise.resolve(new Response(body, init));
  };
  return { request, calls };
}

const concept: Concept = {
  name: "洛必达法则",
  display: "洛必达法则",
  attempts: 4,
  correct: 3,
  streak: 1,
  last_at: "2026-12-01T08:00:00+00:00",
  due_at: "2026-12-03T08:00:00+00:00",
  stability: 3.2,
  retrievability: 0.87,
};

describe("学习与记忆接口", () => {
  it("读取学习概况和笔记", async () => {
    const view = { due: [concept], weak: [], recent: [], stats: { attempts: 4, correct: 3, concepts: 1 } };
    const learning = respond(JSON.stringify(view));
    expect(await fetchLearning(undefined, learning.request)).toEqual(view);
    expect(learning.calls[0].url).toBe("/learning");

    const notes = respond(JSON.stringify({ notes: [{ id: 1, text: "常漏符号", created_at: "", kind: "habit" }] }));
    expect((await fetchNotes(undefined, notes.request))[0].text).toBe("常漏符号");
    expect(notes.calls[0].url).toBe("/memory");
  });

  it("删除知识点时对名字做 URL 编码", async () => {
    const { request, calls } = respond(null, { status: 204 });
    await deleteConcept("a/b 极限", request);
    expect(calls[0].url).toBe(`/learning/concepts/${encodeURIComponent("a/b 极限")}`);
    expect(calls[0].init?.method).toBe("DELETE");
  });

  it("画像用 PUT 写入，空串表示清除", async () => {
    const { request, calls } = respond("{}");
    await saveProfile("goal", "", request);
    expect(calls[0].url).toBe("/learning/profile/goal");
    expect(calls[0].init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ value: "" });
  });

  it("笔记的增、改、删、清空", async () => {
    const { request, calls } = respond("{}");
    await addNote("喜欢看图", "other", request);
    await updateNote(7, "改过", undefined, request);
    await updateNote(7, "改过", "confusion", request);
    await deleteNote(7, request);
    await clearNotes(request);

    expect(calls.map((call) => `${call.init?.method} ${call.url}`)).toEqual([
      "POST /memory",
      "PATCH /memory/7",
      "PATCH /memory/7",
      "DELETE /memory/7",
      "DELETE /memory",
    ]);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ text: "喜欢看图", kind: "other" });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ text: "改过" });
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({ text: "改过", kind: "confusion" });
  });

  it("失败时抛出后端给的原因", async () => {
    const { request } = respond(JSON.stringify({ detail: "没有这个知识点" }), { status: 404 });
    await expect(deleteConcept("x", request)).rejects.toThrow("没有这个知识点");
  });
});

describe("dueLabel", () => {
  const now = new Date(2026, 11, 1, 20, 0); // 本地 12 月 1 日晚上

  it("按本地日历日说相对时间", () => {
    const at = (day: number, hour = 9) => new Date(2026, 11, day, hour).toISOString();
    expect(dueLabel(at(1, 6), now)).toBe("今天到期");
    expect(dueLabel(at(1, 23), now)).toBe("今天到期");
    expect(dueLabel(at(2, 0), now)).toBe("明天");
    expect(dueLabel(at(4), now)).toBe("3 天后");
    expect(dueLabel(new Date(2026, 10, 30, 23).toISOString(), now)).toBe("已逾期 1 天");
    expect(dueLabel(new Date(2026, 10, 25, 9).toISOString(), now)).toBe("已逾期 6 天");
  });
});

describe("accuracyPercent", () => {
  it("没作答是 0，其余四舍五入", () => {
    expect(accuracyPercent({ attempts: 0, correct: 0 })).toBe(0);
    expect(accuracyPercent({ attempts: 3, correct: 2 })).toBe(67);
  });
});

describe("reviewPrompt", () => {
  it("只列前三个到期的知识点", () => {
    expect(reviewPrompt(["A", "B", "C", "D"])).toBe(
      "复习一下这些到期的知识点：A、B、C。请逐个出题检验，一次一道。",
    );
  });
});

describe("dueTotal", () => {
  it("优先用后端给的总数，旧后端没有就退回列表长度", () => {
    expect(dueTotal({ due: [], due_total: 57 })).toBe(57);
    expect(dueTotal({ due: [{} as Concept, {} as Concept] })).toBe(2);
  });
});

describe("profileCard", () => {
  it("有目标时用目标的第一个字，第二行是考试倒计时", () => {
    expect(profileCard(" 清华 计算机 ", 40)).toEqual({
      initial: "清",
      title: "清华 计算机",
      subtitle: "距考试还有 40 天",
    });
  });

  it("没有目标时显示「设置个人资料」，考试日期也没填时提示去填", () => {
    expect(profileCard(null, null)).toEqual({
      initial: "我",
      title: "设置个人资料",
      subtitle: "填一下目标院校和考试日期",
    });
    expect(profileCard("  ", -1).title).toBe("设置个人资料");
  });
});

describe("starters", () => {
  const on = { ...NO_CAPABILITIES, learning: true, quiz: true };
  const labels = (...args: Parameters<typeof starters>) => starters(...args).map((s) => s.label);

  it("按优先级给出最多三个按钮：复习 > 制定计划 > 真题 > 没搞懂的 > 出题", () => {
    expect(labels(on, ["A", "B"], true, 2, true)).toEqual([
      "复习到期的 2 个知识点",
      "制定学习计划",
      "讲讲我没搞懂的",
    ]);
    expect(labels(on, [], true, 0, true)).toEqual(["制定学习计划", "讲讲我没搞懂的", "考我一道题"]);
  });

  it("欢迎页顶部已经有开始复习时，起手按钮不再重复一颗复习", () => {
    expect(labels(on, ["A"], false, 1, false, true)).toEqual(["考我一道题"]);
  });

  it("按钮上的数字用到期总数，不是列表里的名字个数", () => {
    expect(labels(on, ["A", "B"], false, 57)).toEqual(["复习到期的 57 个知识点", "考我一道题"]);
  });

  it("没有到期点、没有卡点笔记、没开出题时对应按钮不出现", () => {
    expect(labels(on, [], false)).toEqual(["考我一道题"]);
    expect(labels({ ...on, quiz: false }, ["A"], false)).toEqual(["复习到期的 1 个知识点"]);
  });

  it("有题库时「刷一道真题」「做一套模拟考」排在考题前面，挤不进前三个就不显示", () => {
    const withBank = { ...NO_CAPABILITIES, quiz: true, bank: true };
    expect(starters(withBank, [], false)[0]).toEqual({ label: "刷一道真题", text: BANK_PROMPT });
    expect(labels(withBank, [], false)).toEqual(["刷一道真题", "做一套模拟考", "考我一道题"]);
    expect(labels({ ...on, bank: true }, ["A", "B"], true, 2)).toEqual([
      "复习到期的 2 个知识点",
      "刷一道真题",
      "做一套模拟考",
    ]);
  });

  it("模拟考不是一句话，交给界面打开真题抽屉的模拟考页签", () => {
    const mock = starters({ ...NO_CAPABILITIES, bank: true }, [], false).find(
      (starter) => starter.label === "做一套模拟考",
    );
    expect(mock && "open" in mock ? mock.open : undefined).toBe("open_exam");
  });

  it("后端没开记忆时，到期和卡点按钮都不出现", () => {
    expect(labels({ ...on, learning: false }, ["A"], true, 1, true)).toEqual(["考我一道题"]);
    expect(starters(NO_CAPABILITIES, ["A"], true, 1, true)).toEqual([]);
  });
});
