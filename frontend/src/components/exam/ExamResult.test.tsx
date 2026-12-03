// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { type ComponentProps, act } from "react";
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

const pageTab = () => host.querySelector(".exam-result-page")?.getAttribute("data-tab");

async function render(props: Partial<ComponentProps<typeof ExamResult>> = {}) {
  const onExit = vi.fn();
  const onRestart = vi.fn();
  await act(async () => {
    root.render(
      <AntApp>
        <ExamResult detail={detail} onExit={onExit} onRestart={onRestart} {...props} />
      </AntApp>,
    );
  });
  return { onExit, onRestart };
}

async function openTab(label: string) {
  await act(async () => {
    [...host.querySelectorAll<HTMLElement>(".ant-segmented-item")]
      .find((item) => item.textContent?.startsWith(label))
      ?.click();
  });
}

async function openMenu() {
  await act(async () => button("更多")?.click());
}

describe("成绩页", () => {
  it("分页：一次只渲染当前页，总览有总分、选择与主观分和用时", async () => {
    await render();
    expect(pageTab()).toBe("overview");
    expect(host.querySelectorAll(".exam-result-page")).toHaveLength(1);
    const text = host.textContent ?? "";
    expect(text).toContain("72");
    expect(text).toContain("/ 100 分");
    expect(text).toContain("40 / 50");
    expect(text).toContain("32 / 50");
    expect(text).toContain("42 秒");
    // 其他页的内容还没渲染。
    expect(text).not.toContain("分题型");
    expect(text).not.toContain("解析：应该选甲。");
    // 页签带失分题数量角标。
    expect(host.querySelector(".exam-result-badge")?.textContent).toBe("1");
  });

  it("成绩取不出来时可以重试，成功后留在同一页", async () => {
    let fail = true;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes("/result")) {
        if (fail) {
          fail = false;
          return Promise.resolve(json({ detail: "成绩暂时取不到" }, 503));
        }
        return Promise.resolve(json(result));
      }
      return Promise.resolve(json({}));
    });
    await render();
    expect(host.textContent).toContain("成绩暂时取不到");
    await act(async () => button("重试")?.click());
    await act(async () => {});
    expect(host.textContent).toContain("72");
  });

  it("切页签只换内容，回到总览时滚动位置按页还原", async () => {
    await render();
    const scroller = host.querySelector<HTMLElement>(".exam-result-scroll");
    expect(scroller).not.toBeNull();
    if (!scroller) return;
    scroller.scrollTop = 120;
    await act(async () => {
      scroller.dispatchEvent(new Event("scroll"));
    });
    await openTab("分析");
    expect(pageTab()).toBe("analysis");
    expect(host.textContent).toContain("分题型");
    await openTab("总览");
    expect(pageTab()).toBe("overview");
    expect(scroller.scrollTop).toBe(120);
  });

  it("总览里的要点可以跳到对应页", async () => {
    await render();
    await act(async () =>
      [...host.querySelectorAll<HTMLElement>(".exam-result-row")]
        .find((row) => row.textContent?.includes("失分题"))
        ?.click(),
    );
    expect(pageTab()).toBe("mistakes");
  });

  it("页签可以由外面控制，切换时通知下标", async () => {
    const onTabChange = vi.fn();
    await render({ tab: 1, onTabChange });
    expect(pageTab()).toBe("analysis");
    await openTab("失分题");
    expect(onTabChange).toHaveBeenCalledWith(2);
    // 受控时外面没改 tab，就停在原来那一页；外面改了才换。
    expect(pageTab()).toBe("analysis");
    await act(async () => {
      root.render(
        <AntApp>
          <ExamResult detail={detail} onExit={vi.fn()} onRestart={vi.fn()} tab={2} onTabChange={onTabChange} />
        </AntApp>,
      );
    });
    expect(pageTab()).toBe("mistakes");
  });

  it("分析页：分题型、分考点、与近十年真题的对照", async () => {
    await render();
    await openTab("分析");
    const text = host.textContent ?? "";
    expect(text).toContain("单选");
    expect(text).toContain("考点甲");
    expect(text).toContain("与近十年真题的对照");
    expect(text).toContain("本卷占比");
    expect(text).toContain("20%");
    expect(host.querySelector("table")).toBeNull();
  });

  it("考点名完整放进 DOM，不靠截断；超过 6 项的收进「展开全部」", async () => {
    const longName = "马克思主义基本原理概论";
    payload = {
      ...result,
      by_topic: Array.from({ length: 8 }, (_, index) => ({
        topic: index === 0 ? longName : `考点${index}`,
        questions: 1,
        score: index,
        max: 10,
      })),
    };
    await render();
    await openTab("分析");
    const labels = [...host.querySelectorAll(".exam-result-meter-label")].map((item) => item.textContent);
    expect(labels).toContain(longName);
    const label = [...host.querySelectorAll(".exam-result-meter-label")].find((item) => item.textContent === longName);
    expect(label?.getAttribute("title")).toBeNull();

    const more = button("展开全部8项");
    expect(more).toBeTruthy();
    const fold = host.querySelector(".exam-result-fold");
    expect(fold?.getAttribute("data-open")).toBe("false");
    expect(fold?.hasAttribute("inert")).toBe(true);
    await act(async () => more?.click());
    expect(fold?.getAttribute("data-open")).toBe("true");
    expect(fold?.hasAttribute("inert")).toBe(false);
    expect(button("收起")?.getAttribute("aria-expanded")).toBe("true");
    await act(async () => button("收起")?.click());
    expect(fold?.getAttribute("data-open")).toBe("false");
  });

  it("失分题页：卡片默认折叠，点开才看到作答、答案和解析，并能问 AI", async () => {
    const onAsk = vi.fn();
    await render({ onAsk });
    await openTab("失分题");
    expect(host.textContent).not.toContain("你的作答：B");
    const head = host.querySelector<HTMLElement>(".exam-result-mistake-head");
    expect(head?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => head?.click());
    expect(head?.getAttribute("aria-expanded")).toBe("true");
    const text = host.textContent ?? "";
    expect(text).toContain("你的作答：B");
    expect(text).toContain("正确答案：A");
    expect(text).toContain("解析：应该选甲。");
    // 原题的选项也要列出来：正确答案和学生的选择各自标出来，才方便对照。
    const rows = [...host.querySelectorAll<HTMLElement>(".bank-options.is-review .bank-option")];
    expect(rows).toHaveLength(4);
    expect(rows[0]?.textContent).toContain("甲");
    expect(rows[0]?.classList.contains("is-correct")).toBe(true);
    expect(rows[1]?.textContent).toContain("乙");
    expect(rows[1]?.classList.contains("is-wrong")).toBe(true);
    expect(rows[2]?.classList.contains("is-wrong")).toBe(false);
    expect(rows[0]?.querySelector('[aria-label="正确答案"]')).not.toBeNull();
    expect(rows[1]?.querySelector('[aria-label="你选的，不对"]')).not.toBeNull();
    await act(async () => button("问AI")?.click());
    expect(onAsk).toHaveBeenCalledOnce();
    expect(String(onAsk.mock.calls[0][0])).toContain("正确答案：A");
  });

  it("没有失分题时给一句说明，没接「问 AI」就不显示按钮", async () => {
    payload = { ...result, mistakes: [] };
    await render();
    await openTab("失分题");
    expect(host.textContent).toContain("没有失分题");
    expect(button("问AI")).toBeUndefined();
  });

  it("观察页：还没有观察时，居中的主按钮生成它", async () => {
    payload = { ...result, exam: { ...exam, status: "submitted" } };
    await render({ detail: { ...detail, exam: { ...exam, status: "submitted" } } });
    expect(calls.some((call) => call.method === "POST" && call.url.includes("/observation"))).toBe(false);
    await openTab("观察");
    const start = button("分析我的作答");
    expect(start?.closest(".exam-result-empty")).not.toBeNull();
    expect(host.textContent).toContain("看看你这次的作答节奏和习惯");
    expect(button("重新分析")).toBeUndefined();
    await act(async () => start?.click());
    expect(host.textContent).toContain("选择题停得久");
  });

  it("交卷后自动写观察；已有观察时「重新分析」放在标题行右侧", async () => {
    await render();
    // 批改完成后自动生成，不用再点一次。
    expect(calls.some((call) => call.method === "POST" && call.url.includes("/observation"))).toBe(true);
    await openTab("观察");
    expect(host.textContent).toContain("选择题停得久");
    const again = button("重新分析");
    expect(again?.closest(".exam-result-card-head")).not.toBeNull();
    await act(async () => again?.click());
    const regenerated = calls.filter((call) => call.method === "POST" && call.url.includes("/observation"));
    expect(regenerated).toHaveLength(2);
    expect(regenerated[1].body).toMatchObject({ regenerate: true });
  });

  it("观察失败时在页内给可重试的提示条，不动其他内容", async () => {
    payload = { ...result, exam: { ...exam, status: "submitted" } };
    const original = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("/observation")
        ? Promise.resolve(json({ detail: "模型不可用" }, 503))
        : original(input, init),
    );
    await render({ detail: { ...detail, exam: { ...exam, status: "submitted" } } });
    await openTab("观察");
    await act(async () => button("分析我的作答")?.click());
    expect(host.querySelector(".ant-alert")).not.toBeNull();
    expect(button("重试")).toBeTruthy();
    expect(button("分析我的作答")).toBeTruthy();
  });

  it("每题用时在观察页下半部，带行为摘要", async () => {
    payload = {
      ...result,
      behaviors: [
        {
          question_id: "q1",
          number: 1,
          behavior: {
            view_ms: 52_000,
            first_input_ms: 8_000,
            input_ms: 0,
            edits: 2,
            choice_changes: [],
            text_changes: [],
            focus_away: 0,
            board_used: false,
            board_strokes: 0,
            board_ms: 0,
          },
        },
      ],
    };
    await render();
    await openTab("观察");
    expect(host.textContent).toContain("每题用时");
    expect(host.textContent).toContain("停留 52 秒 · 8 秒后开始作答 · 改动 2 次");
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

  it("更多菜单是底部面板，Esc 和取消都能收起", async () => {
    await render();
    expect(host.querySelector(".exam-result-sheet")).toBeNull();
    await openMenu();
    const sheet = host.querySelector<HTMLElement>(".exam-result-sheet");
    expect(sheet).not.toBeNull();
    for (const label of ["打印试卷", "打印答案与解析", "导出Word（试卷）", "导出Word（含答案）", "再考一次", "删除"]) {
      expect(
        [...(sheet?.querySelectorAll("button") ?? [])].some((item) => item.textContent?.replace(/\s+/g, "") === label),
      ).toBe(true);
    }
    await act(async () => {
      sheet?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host.querySelector(".exam-result-sheet")).toBeNull();
    await openMenu();
    await act(async () => host.querySelector<HTMLElement>(".exam-result-sheet-cancel")?.click());
    expect(host.querySelector(".exam-result-sheet")).toBeNull();
  });

  it(
    "更多菜单：打印试卷不含答案，打印答案与解析带正确答案",
    async () => {
      await render();
      await openMenu();
      await act(async () => button("打印试卷")?.click());
      expect(host.querySelector(".exam-result-sheet")).toBeNull();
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

      await openMenu();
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
    await openMenu();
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
    await openMenu();
    await act(async () => button("导出Word（含答案）")?.click());
    expect(calls.some((call) => call.url.includes("export.docx?answers=1"))).toBe(true);
    await vi.waitFor(() => expect(document.body.textContent).toContain("已开始下载 exam-e1-answers.docx"));
  });

  it("Tauri 里导出走原生保存对话框和文件写入", async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    try {
      await render();
      await openMenu();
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
      await openMenu();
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
      await openMenu();
      await act(async () => button("导出Word（试卷）")?.click());
      await vi.waitFor(() => expect(document.body.textContent).toContain("没能保存文件：dialog.save not allowed"));
    } finally {
      delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });

  it("更多菜单：删除要先确认", async () => {
    const { onExit } = await render();
    await openMenu();
    await act(async () => button("删除")?.click());
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    expect(host.querySelector(".exam-result-sheet-confirm")).not.toBeNull();
    await act(async () => button("删除")?.click());
    expect(calls.some((call) => call.method === "DELETE" && call.url.endsWith("/bank/exams/e1"))).toBe(true);
    await vi.waitFor(() => expect(onExit).toHaveBeenCalled());
  });

  it("再考一次按同样的卷种和科目组新卷（总览按钮和更多菜单都行）", async () => {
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

    onRestart.mockClear();
    await openMenu();
    await act(async () =>
      [...host.querySelectorAll<HTMLElement>(".exam-result-sheet-item")]
        .find((item) => item.textContent === "再考一次")
        ?.click(),
    );
    await vi.waitFor(() => expect(onRestart).toHaveBeenCalled());
  });
});
