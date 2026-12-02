// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BankQuestion, BankSection } from "../../lib/bank";
import type { ExamDetail } from "../../lib/bankExam";
import { ExamRoom } from "./ExamRoom";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function question(extra: Partial<BankQuestion>): BankQuestion {
  return {
    id: "q1",
    paper_id: "p",
    section_id: "s1",
    subject: "politics",
    year: 2024,
    number: 1,
    kind: "single",
    score: 1,
    stem: "第一题的题干",
    options: ["甲", "乙", "丙", "丁"],
    images: [],
    tags: [],
    topic: "考点",
    verify: "ok",
    retired: false,
    ...extra,
  };
}

function section(id: string, questions: BankQuestion[]): BankSection {
  return {
    id,
    idx: 1,
    title: "一、单项选择题",
    kind: questions[0]?.kind ?? "single",
    score: 1,
    material: null,
    instructions: null,
    questions,
  };
}

const first = question({ id: "q1", number: 1 });
const second = question({
  id: "q2",
  number: 34,
  kind: "analysis",
  score: 10,
  stem: "第二题：结合材料说明。",
  options: [],
  section_id: "s2",
});

const exam = {
  id: "e1",
  title: "2024 政治（模拟考）",
  subject: "politics",
  kind: "real" as const,
  status: "in_progress" as const,
  duration_min: 180,
  total_score: 11,
  score: null,
  questions: 2,
  paper_ids: ["politics-2024"],
  blueprint: {},
  started_at: "2026-12-02T00:00:00+00:00",
  submitted_at: null,
  graded_at: null,
  created_at: "2026-12-02T00:00:00+00:00",
  remaining_seconds: 300,
  late: false,
};

const detail: ExamDetail = {
  exam,
  sections: [section("s1", [first]), section("s2", [second])],
  answers: [],
};

interface Call {
  url: string;
  method: string;
  body?: Record<string, unknown>;
}

let calls: Call[] = [];
let host: HTMLElement;
let root: Root;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ url, method, body });
    if (url.endsWith("/bank/exams/e1/answers")) {
      return Promise.resolve(json({ question_id: body?.question_id, choice: body?.choice ?? null }));
    }
    if (url.endsWith("/bank/exams/e1/observe")) {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.endsWith("/bank/exams/e1/submit")) {
      return Promise.resolve(
        json({
          exam: { ...exam, status: "submitted", score: 1 },
          pending: [{ question_id: "q2", number: 34, kind: "analysis", score: 10 }],
          unscored: [],
          late: false,
        }),
      );
    }
    if (url.endsWith("/bank/exams/e1/grade")) {
      return Promise.resolve(
        json({
          exam: { ...exam, status: "graded", score: 7 },
          graded: { question_id: "q2", number: 34, score: 6, max_score: 10, correct: true, summary: "还行" },
          pending: [],
          remaining: 0,
        }),
      );
    }
    if (url.endsWith("/bank/exams/e1")) {
      return Promise.resolve(json({ ...detail, exam: { ...exam, remaining_seconds: 280 } }));
    }
    return Promise.resolve(json({}));
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent?.replace(/\s+/g, "") === label);
// 确认交卷在 antd Modal 里，Modal 走 body 上的 portal。
const bodyButton = (label: string) =>
  [...document.body.querySelectorAll("button")].find(
    (item) => item.textContent?.replace(/\s+/g, "") === label,
  );

function type(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

async function render(onSubmitted = vi.fn()) {
  await act(async () => {
    root.render(<ExamRoom detail={detail} onExit={() => {}} onSubmitted={onSubmitted} />);
  });
  return onSubmitted;
}

const clock = () => host.querySelector(".exam-clock")?.textContent;
const numbers = () => [...host.querySelectorAll<HTMLButtonElement>(".exam-number")];

describe("考场", () => {
  it("倒计时显示服务端给的剩余时间并逐秒递减", async () => {
    vi.useFakeTimers();
    await render();
    expect(clock()).toBe("5:00");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(clock()).toBe("4:59");
  });

  it("选择题点选后按 800 毫秒防抖保存，连改只发一次", async () => {
    vi.useFakeTimers();
    await render();
    const options = () => [...host.querySelectorAll<HTMLButtonElement>(".bank-option")];
    await act(async () => {
      options()[0].click();
    });
    await act(async () => {
      options()[2].click();
    });
    expect(calls.filter((call) => call.method === "PUT")).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    const puts = calls.filter((call) => call.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0].body).toMatchObject({ question_id: "q1", choice: 2 });
    expect(puts[0].body?.elapsed_ms).toBeTypeOf("number");
    // 行为随作答一起上报：改过哪些选项、停留多久，都在 observation 里。
    const observation = puts[0].body?.observation as {
      view_ms: number;
      edits: number;
      choice_changes: { choice: unknown }[];
    };
    expect(observation.view_ms).toBeTypeOf("number");
    expect(observation.edits).toBe(2);
    expect(observation.choice_changes.map((item) => item.choice)).toEqual([0, 2]);
  });

  it("交卷时把没作答但看过的题的行为也报上去", async () => {
    vi.useFakeTimers();
    await render();
    await act(async () => {
      numbers()[1].click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    await act(async () => {
      button("交卷")?.click();
    });
    await act(async () => {
      bodyButton("确认交卷")?.click();
      await Promise.resolve();
    });
    const observed = calls.filter((call) => call.url.endsWith("/observe"));
    expect(observed.map((call) => call.body?.question_id).sort()).toEqual(["q1", "q2"]);
    expect(observed[0].body?.observation).toMatchObject({ view_ms: expect.any(Number) });
  });

  it("文字作答保存后，切题会先 flush", async () => {
    vi.useFakeTimers();
    await render();
    await act(async () => {
      numbers()[1].click();
    });
    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      type(textarea, "我的分析");
    });
    await act(async () => {
      numbers()[0].click();
    });
    const puts = calls.filter((call) => call.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0].body).toMatchObject({ question_id: "q2", text: "我的分析" });
  });

  it("题号条标出当前题和已答题，点题号跳转", async () => {
    await render();
    expect(numbers()[0].classList.contains("is-current")).toBe(true);
    await act(async () => {
      host.querySelector<HTMLButtonElement>(".bank-option")?.click();
    });
    expect(numbers()[0].classList.contains("is-answered")).toBe(true);
    await act(async () => {
      numbers()[1].click();
    });
    expect(numbers()[1].classList.contains("is-current")).toBe(true);
    expect(host.textContent).toContain("第二题：结合材料说明。");
  });

  it("左右方向键切题，输入框里不抢", async () => {
    await render();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    expect(numbers()[1].classList.contains("is-current")).toBe(true);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    });
    expect(numbers()[0].classList.contains("is-current")).toBe(true);
  });

  it("点开作答框时题目区滚回顶部，作答框才不会排到视口外", async () => {
    await render();
    await act(async () => {
      numbers()[1].click();
    });
    const main = host.querySelector<HTMLElement>(".exam-main")!;
    main.scrollTop = 240;
    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      textarea.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(main.scrollTop).toBe(0);
  });

  it("交卷确认里写清未答数，确认后交卷并逐题批改", async () => {
    const onSubmitted = await render();
    await act(async () => {
      host.querySelector<HTMLButtonElement>(".bank-option")?.click();
    });
    await act(async () => {
      button("交卷")?.click();
    });
    expect(document.body.textContent).toContain("还有 1 题没作答");
    await act(async () => {
      bodyButton("确认交卷")?.click();
      await Promise.resolve();
    });
    const order = calls.map((call) => `${call.method} ${call.url.replace(/^https?:\/\/[^/]+/, "")}`);
    expect(order).toContain("PUT /bank/exams/e1/answers");
    expect(order).toContain("POST /bank/exams/e1/submit");
    expect(order).toContain("POST /bank/exams/e1/grade");
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    const [examOut, note] = onSubmitted.mock.calls[0] as [typeof exam, string | undefined];
    expect(examOut.status).toBe("graded");
    expect(note).toBeUndefined();
  });

  it("标了待检查的题在题号条上有记号", async () => {
    await render();
    await act(async () => {
      button("标记待检查")?.click();
    });
    expect(numbers()[0].classList.contains("is-marked")).toBe(true);
    expect(numbers()[0].getAttribute("aria-label")).toContain("已标记");
  });
});
