// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BankSection } from "../../lib/bank";
import type { ExamDetail, ExamResult as ResultData } from "../../lib/bankExam";
import { ExamResult } from "./ExamResult";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const nativeSave = vi.hoisted(() => vi.fn());
const nativeWrite = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: nativeSave }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  writeFile: nativeWrite,
  stat: async () => ({ size: 4 }),
  BaseDirectory: { Document: 1 },
}));

function stubObjectUrls() {
  Object.defineProperty(URL, "createObjectURL", { value: vi.fn(() => "blob:x"), configurable: true });
  Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
}

const section: BankSection = {
  id: "s1",
  idx: 1,
  title: "一、单项选择题",
  kind: "single",
  score: 10,
  material: null,
  instructions: null,
  questions: [
    {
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
      topic: "考点甲",
      verify: "ok",
      retired: false,
    },
  ],
};

const exam = {
  id: "e1",
  title: "2024 政治（模拟考）",
  subject: "politics",
  kind: "real" as const,
  status: "graded" as const,
  duration_min: 180,
  total_score: 100,
  score: 72,
  questions: 1,
  paper_ids: ["politics-2024"],
  blueprint: {
    rule: "real",
    questions: 1,
    score_total: 100,
    years: { "2024": 1 },
    topics: { 考点甲: 1 },
  },
  started_at: "2026-12-02T00:00:00+00:00",
  submitted_at: "2026-12-02T02:00:00+00:00",
  graded_at: "2026-12-02T02:10:00+00:00",
  created_at: "2026-12-02T00:00:00+00:00",
  remaining_seconds: 0,
  late: false,
};

const detail: ExamDetail = {
  exam,
  sections: [section],
  answers: [
    { question_id: "q1", choice: [1], text: null, image_path: null, elapsed_ms: 42_000 },
  ],
};

const result: ResultData = {
  exam,
  score: 72,
  total_score: 100,
  choice_score: 40,
  choice_max: 50,
  text_score: 32,
  text_max: 50,
  by_kind: [{ kind: "single", questions: 1, score: 40, max: 50, correct: 40 }],
  by_topic: [{ topic: "考点甲", questions: 1, score: 40, max: 50 }],
  compare: [
    { topic: "考点甲", exam_questions: 1, exam_share: 0.2, history_questions: 12, history_share: 0.1, lost: 10 },
  ],
  timing: {
    total_ms: 42_000,
    answered: 1,
    average_ms: 42_000,
    items: [{ question_id: "q1", number: 1, elapsed_ms: 42_000 }],
  },
  mistakes: [
    {
      question_id: "q1",
      number: 1,
      kind: "single",
      topic: "考点甲",
      stem: "第一题的题干",
      options: ["甲", "乙", "丙", "丁"],
      images: [],
      choice: [1],
      answer: { choices: [0] },
      explanation: "解析：应该选甲。",
      solution: null,
      score: 0,
      max_score: 1,
    },
  ],
  pending: [],
  unscored: [],
};

let calls: { url: string; method: string; body?: unknown }[] = [];
let payload: ResultData = result;
let host: HTMLElement;
let root: Root;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  calls = [];
  payload = result;
  nativeSave.mockReset().mockResolvedValue("/picked/exam-e1.docx");
  nativeWrite.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.includes("/result")) return Promise.resolve(json(payload));
    if (url.includes("/observation")) {
      return Promise.resolve(
        json({ text: "选择题停得久，最后两题才开始写得快。", generated_at: "2026-12-02T02:20:00+00:00" }),
      );
    }
    if (url.includes("/grade")) {
      return Promise.resolve(json({ exam, graded: null, pending: [], remaining: 0 }));
    }
    if (url.includes("export.docx")) return Promise.resolve(new Response("docx"));
    return Promise.resolve(json({}));
  });
  vi.stubGlobal(
    "print",
    vi.fn(() => window.dispatchEvent(new Event("beforeprint"))),
  );
  vi.stubGlobal("open", vi.fn());
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent?.replace(/\s+/g, "") === label);

async function render(onExit = vi.fn(), onRestart = vi.fn()) {
  await act(async () => {
    root.render(
      <AntApp>
        <ExamResult detail={detail} onExit={onExit} onRestart={onRestart} />
      </AntApp>,
    );
  });
  return { onExit, onRestart };
}

describe("成绩页", () => {
  it("显示总分、选择与主观分、分题型、分考点、对照与错题", async () => {
    await render();
    const text = host.textContent ?? "";
    expect(text).toContain("72");
    expect(text).toContain("/ 100 分");
    expect(text).toContain("40 / 50");
    expect(text).toContain("32 / 50");
    expect(text).toContain("单选");
    expect(text).toContain("考点甲");
    expect(text).toContain("近十年真题的考点分布对照");
    expect(text).toContain("42 秒");
    expect(text).toContain("你的作答：B");
    expect(text).toContain("正确答案：A");
    expect(text).toContain("解析：应该选甲。");
  });

  it("交卷后自动让 AI 根据作答过程写一段观察，也能重新分析", async () => {
    await render();
    // 批改完成后自动生成，不用再点一次。
    expect(calls.some((call) => call.method === "POST" && call.url.includes("/observation"))).toBe(true);
    expect(host.textContent).toContain("选择题停得久");
    expect(button("重新分析")).toBeTruthy();
    await act(async () => button("重新分析")?.click());
    const regenerated = calls.filter((call) => call.method === "POST" && call.url.includes("/observation"));
    expect(regenerated).toHaveLength(2);
    expect(regenerated[1].body).toMatchObject({ regenerate: true });
  });

  it("还没批完时显示待批数并能继续批改", async () => {
    payload = {
      ...result,
      pending: [{ question_id: "q2", number: 34, kind: "analysis", score: 10 }],
    };
    await render();
    expect(host.textContent).toContain("还有 1 道主观题没批完");
    await act(async () => button("继续批改")?.click());
    expect(calls.some((call) => call.url.includes("/grade"))).toBe(true);
  });

  it(
    "打印试卷不含答案，打印答案与解析带正确答案",
    async () => {
    await render();
    await act(async () => button("打印试卷")?.click());
    const sheet = document.body.querySelector(".exam-print");
    expect(sheet).not.toBeNull();
    expect(sheet?.textContent).toContain("答题卡（我的作答）");
    expect(sheet?.textContent).not.toContain("答案与解析");
    // 打印视图等公式和图片渲染完才调打印对话框。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
    });
    expect(vi.mocked(globalThis.print)).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(document.body.querySelector(".exam-print")).toBeNull();

    await act(async () => button("打印答案与解析")?.click());
    // 打印答案卷前会提醒「只含失分题」，确认后才生成打印视图。
    const confirm = () =>
      Array.from(document.querySelectorAll("button")).find(
        (item) => item.textContent?.replace(/\s+/g, "") === "继续打印",
      );
    await act(async () => {
      await vi.waitFor(() => expect(confirm()).toBeTruthy(), { timeout: 5000, interval: 50 });
      confirm()?.click();
      await vi.waitFor(() => expect(document.body.querySelector(".exam-print")).not.toBeNull(), {
        timeout: 5000,
        interval: 50,
      });
    });
    const answerSheet = document.body.querySelector(".exam-print");
    expect(answerSheet?.textContent).toContain("答案与解析");
    expect(answerSheet?.textContent).toContain("正确答案：A");
    },
    15000,
  );

  it("点打印后先有「正在准备」的提示，设备打不开系统打印时改为导出 Word 并说明", async () => {
    vi.stubGlobal("print", vi.fn());
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    stubObjectUrls();
    await render();
    await act(async () => button("打印试卷")?.click());
    expect(document.body.textContent).toContain("正在准备打印");
    await act(async () => {
      await vi.waitFor(() => expect(calls.some((call) => call.url.includes("export.docx?answers=0"))).toBe(true), {
        timeout: 5000,
        interval: 50,
      });
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain("这台设备打不开系统打印"));
    expect(click).toHaveBeenCalled();
  });

  it("导出 Word 带答案时请求 answers=1，并提示已开始下载", async () => {
    stubObjectUrls();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await render();
    await act(async () => button("导出Word（含答案）")?.click());
    expect(calls.some((call) => call.url.includes("export.docx?answers=1"))).toBe(true);
    await vi.waitFor(() => expect(document.body.textContent).toContain("已开始下载 exam-e1-answers.docx"));
  });

  it("Tauri 里导出走原生保存对话框和文件写入", async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    try {
      await render();
      await act(async () => button("导出Word（试卷）")?.click());
      await vi.waitFor(() => expect(nativeSave).toHaveBeenCalled());
      expect(nativeSave.mock.calls[0][0]).toMatchObject({ defaultPath: "exam-e1.docx" });
      expect(nativeWrite).toHaveBeenCalledWith("/picked/exam-e1.docx", expect.any(Uint8Array));
      await vi.waitFor(() => expect(document.body.textContent).toContain("已保存 exam-e1.docx 到你选的位置"));
    } finally {
      delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });

  it("Tauri 里用户取消保存只提示已取消，不报错", async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    nativeSave.mockResolvedValueOnce(null);
    try {
      await render();
      await act(async () => button("导出Word（试卷）")?.click());
      await vi.waitFor(() => expect(document.body.textContent).toContain("已取消保存"));
      expect(nativeWrite).not.toHaveBeenCalled();
      expect(document.body.querySelector(".ant-message-error")).toBeNull();
    } finally {
      delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });

  it("保存失败时弹出带原因的错误提示", async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    nativeSave.mockRejectedValueOnce("dialog.save not allowed");
    try {
      await render();
      await act(async () => button("导出Word（试卷）")?.click());
      await vi.waitFor(() => expect(document.body.textContent).toContain("没能保存文件：dialog.save not allowed"));
    } finally {
      delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });

  it("再考一次按同样的卷种和科目组新卷", async () => {
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes("/result")) return Promise.resolve(json(result));
      if (url.endsWith("/bank/exams")) {
        return Promise.resolve(json({ ...exam, id: "e2", status: "in_progress", score: null }));
      }
      return Promise.resolve(json({}));
    });
    const { onRestart } = await render();
    await act(async () => button("再考一次")?.click());
    const created = calls.find((call) => call.method === "POST" && call.url.endsWith("/bank/exams"));
    expect(created).toBeDefined();
    expect(onRestart).toHaveBeenCalledWith(expect.objectContaining({ id: "e2" }));
  });
});
