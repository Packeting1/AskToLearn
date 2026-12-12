// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BankPanel } from "./BankPanel";
import { bankCache } from "../lib/bankCache";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const paper = {
  id: "math2-2016",
  subject: "math2",
  year: 2016,
  title: "2016 数学二",
  score_total: 150,
  duration_min: 180,
  questions: 23,
};

const question = {
  id: "math2-2016-1",
  paper_id: "math2-2016",
  section_id: "math2-2016-s1",
  subject: "math2",
  year: 2016,
  number: 1,
  kind: "choice",
  score: 4,
  stem: "求 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$ 的值",
  options: ["0", "1", "2", "3"],
  images: [],
  tags: ["极限"],
  topic: "极限",
  verify: "ok",
  retired: false,
};

let calls: string[] = [];
let host: HTMLElement;
let root: Root;
/** 桩后端里的标记状态，和发出的标记请求（`题目 id:kind`）。 */
let markState: Record<string, string> = {};
let puts: string[] = [];
let recommendReply = { questions: [question], topics: ["极限"], fallback: false };

function json(body: unknown) {
  return Response.json(body);
}

/** 桩后端：试卷、考点词表（政治平铺、408 按章）、搜索和单题都覆盖。 */
function serve() {
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const subject = new URL(url, "http://x").searchParams.get("subject");
    if (url.includes("/bank/marks/")) {
      const questionId = decodeURIComponent(url.split("/bank/marks/")[1]);
      const kind = JSON.parse(String(init?.body)).kind as string | null;
      puts.push(`${questionId}:${kind}`);
      if (kind === null) delete markState[questionId];
      else markState[questionId] = kind;
      return Promise.resolve(json({ question_id: questionId, kind, note: null }));
    }
    if (url.includes("/bank/marks")) {
      return Promise.resolve(
        json({
          marks: Object.entries(markState).map(([question_id, kind]) => ({ question_id, kind, note: null })),
        }),
      );
    }
    if (url.includes("/bank/recommend")) return Promise.resolve(json(recommendReply));
    if (url.includes("/bank/topics")) {
      const body =
        subject === "cs408"
          ? { chapters: [{ chapter: "线性表", topics: [{ topic: "链表", questions: 3 }] }] }
          : { chapters: [{ chapter: "", topics: [{ topic: "运动与静止", questions: 1 }] }] };
      return Promise.resolve(json(body));
    }
    if (url.includes("/bank/search")) {
      return Promise.resolve(
        json({
          results: [{ question, score: 0.03, matched: "semantic" }],
          total: 1,
          semantic: true,
        }),
      );
    }
    if (url.includes("/bank/questions/math2-2016-1")) {
      return Promise.resolve(
        json({
          question,
          section: {
            id: "math2-2016-s1",
            idx: 1,
            title: "一、选择题",
            kind: "choice",
            score: 4,
            material: null,
            instructions: null,
            questions: [question],
          },
        }),
      );
    }
    if (url.includes("/bank/questions")) {
      return Promise.resolve(json({ questions: [question], total: 1 }));
    }
    if (url.includes("/bank/papers")) return Promise.resolve(json({ papers: [paper] }));
    return Promise.resolve(json({ subject: "math2", by: "tag", groups: [] }));
  });
  return calls;
}

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
/** 搜索框有 300ms 防抖，等它发出去。 */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });

async function render(
  embedding = false,
  onContext?: (state: { tab: string; questionId?: string }) => void,
) {
  await act(async () => {
    root.render(
      <AntApp>
        <BankPanel
          open
          onClose={() => {}}
          onAsk={() => {}}
          embedding={embedding}
          onContext={onContext}
        />
      </AntApp>,
    );
  });
  await flush();
  // 抽屉是异步挂载的（rc-drawer 的动画和 portal），多等一帧才拿得到里面控件。
  await act(async () => {});
  await act(async () => {});
}

/** 输入框是受控的：直接改 value 再派发 input 事件，React 才认。 */
async function type(text: string) {
  const input = document.body.querySelector<HTMLInputElement>('input[aria-label="搜索真题"]');
  expect(input).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, text);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      if (query === "(min-width: 1100px)") return window.innerWidth >= 1100;
      if (query === "(max-width: 559px)") return window.innerWidth <= 559;
      return false;
    },
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  calls = [];
  markState = {};
  puts = [];
  recommendReply = { questions: [question], topics: ["极限"], fallback: false };
  // 只读缓存是进程内的：每个用例从干净的一份开始。
  bankCache.clear();
  serve();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("BankPanel 的全屏显示", () => {
  async function renderMode(bankMode: "side" | "full", onBankMode = vi.fn()) {
    await act(async () => {
      root.render(
        <AntApp>
          <BankPanel open onClose={() => {}} onAsk={() => {}} bankMode={bankMode} onBankMode={onBankMode} />
        </AntApp>,
      );
    });
    await flush();
    await act(async () => {});
    await act(async () => {});
    return onBankMode;
  }
  const toggle = () => document.querySelector<HTMLButtonElement>(".bank-mode-toggle");

  it("宽窗口有切换按钮，点一下把偏好换成另一种", async () => {
    vi.stubGlobal("innerWidth", 1280);
    const onBankMode = await renderMode("side");
    expect(document.querySelector(".bank-drawer.is-full")).toBeNull();
    expect(toggle()?.getAttribute("aria-label")).toBe("铺满工作区");
    act(() => toggle()?.click());
    expect(onBankMode).toHaveBeenCalledWith("full");
  });

  it("铺满工作区时可切回侧边", async () => {
    vi.stubGlobal("innerWidth", 1280);
    const onBankMode = await renderMode("full");
    expect(document.querySelector(".bank-drawer.is-full")).not.toBeNull();
    expect(toggle()?.getAttribute("aria-label")).toBe("侧边显示");
    act(() => toggle()?.click());
    expect(onBankMode).toHaveBeenCalledWith("side");
  });

  it("窄窗口本来就铺满，不显示切换按钮", async () => {
    vi.stubGlobal("innerWidth", 600);
    await renderMode("side");
    expect(toggle()).toBeNull();
    expect(document.querySelector(".bank-drawer.is-full")).not.toBeNull();
  });
});

describe("BankPanel 报给模型的状态", () => {
  it("只报页签和当前题号，不报答案和作答", async () => {
    const onContext = vi.fn();
    await render(false, onContext);
    expect(onContext).toHaveBeenCalledWith({ tab: "practice", questionId: undefined });

    const draw = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("随机一题"),
    );
    await act(async () => draw?.click());
    await flush();

    expect(onContext).toHaveBeenLastCalledWith({
      tab: "practice",
      questionId: "math2-2016-1",
    });
    const reported = onContext.mock.calls.map(([state]) => state);
    expect(JSON.stringify(reported)).not.toContain("options");
    expect(JSON.stringify(reported)).not.toContain("answer");
  });
});

describe("BankPanel 的考点筛选", () => {
  it("打开时按当前科目取考点词表，而不是统计里的全部标签", async () => {
    await render();

    expect(calls.some((url) => url.includes("/bank/topics?subject=politics"))).toBe(true);
    expect(calls.some((url) => url.includes("/bank/stats"))).toBe(false);
  });

  it("换科目就换一份词表", async () => {
    await render();

    const label = document.querySelector<HTMLElement>('.ant-segmented-item-label[title="408"]');
    const radio = label?.parentElement?.querySelector<HTMLInputElement>("input");
    expect(radio).not.toBeNull();
    act(() => radio?.click());
    await act(async () => {});

    expect(calls.some((url) => url.includes("/bank/topics?subject=cs408"))).toBe(true);
    // 上一科的考点不能留在下拉里（分组和选项内容由 topicGroups 的单元测试覆盖）。
    const picked = document.querySelector(".bank-filter-row .ant-select-selection-item");
    expect(picked).toBeNull();
  });
});

describe("真题练习页的搜索", () => {
  it("配了嵌入服务时按关键词和语义搜，结果标出来源", async () => {
    await render(true);
    await type("换元求极限");

    expect(calls.some((url) => url.includes("/bank/search") && url.includes("q="))).toBe(true);
    const text = document.body.textContent ?? "";
    expect(text).toContain("2016 数学二 第 1 题");
    expect(text).toContain("语义");
    expect(text).toContain("关键词和语义一起排的序");
  });

  it("没配嵌入服务时退回只搜关键词", async () => {
    await render(false);
    await type("极限");

    expect(calls.some((url) => url.includes("/bank/search"))).toBe(false);
    expect(calls.some((url) => url.includes("/bank/questions") && url.includes("q="))).toBe(true);
    expect(document.body.textContent).toContain("只用了关键词");
  });

  it("点一条结果打开这道题", async () => {
    await render(true);
    await type("求极限");

    const hit = [...document.body.querySelectorAll("button")].find((item) =>
      item.textContent?.includes("2016 数学二 第 1 题"),
    );
    await act(async () => hit?.click());
    await flush();

    expect(calls.some((url) => url.includes("/bank/questions/math2-2016-1"))).toBe(true);
    expect(document.body.textContent).toContain("求");
  });

  it("没有命中时给一句说明", async () => {
    vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("/bank/search")) {
        return Promise.resolve(json({ results: [], total: 0, semantic: true }));
      }
      if (url.includes("/bank/papers")) return Promise.resolve(json({ papers: [paper] }));
      return Promise.resolve(json({ subject: "math2", by: "tag", groups: [] }));
    });
    await render(true);
    await type("量子力学");

    expect(document.body.textContent).toContain("没有找到");
  });
});

const tab = (label: string) =>
  [...document.body.querySelectorAll<HTMLElement>(".ant-tabs-tab")].find(
    (item) => item.textContent?.trim() === label,
  );

/** 重新给一次 open：关掉再打开就是用户切走再回来。 */
async function open(next: boolean) {
  await act(async () => {
    root.render(
      <AntApp>
        <BankPanel open={next} onClose={() => {}} onAsk={() => {}} />
      </AntApp>,
    );
  });
  await flush();
}

const requests = (pattern: string | ((url: string) => boolean)) =>
  calls.filter((url) => (typeof pattern === "string" ? url.includes(pattern) : pattern(url))).length;
const allPapersRequests = () =>
  requests((url) => {
    const parsed = new URL(url);
    return parsed.pathname === "/bank/papers" && !parsed.search;
  });

describe("真题面板的只读缓存", () => {
  it("切回「试卷」页签不重复拉试卷列表", async () => {
    await render();
    act(() => tab("试卷")?.click());
    await flush();
    expect(allPapersRequests()).toBe(1);
    expect(document.querySelectorAll(".bank-paper-years button")).toHaveLength(1);

    act(() => tab("练习")?.click());
    await flush();
    act(() => tab("试卷")?.click());
    await flush();

    expect(allPapersRequests()).toBe(1);
    expect(document.querySelectorAll(".bank-paper-years button")).toHaveLength(1);
  });

  it("关掉再打开时命中缓存，不再拉试卷和考点", async () => {
    await render();
    expect(requests("/bank/topics?subject=politics")).toBe(1);
    expect(requests("/bank/papers?subject=politics")).toBe(1);

    await open(false);
    await open(true);

    expect(requests("/bank/topics?subject=politics")).toBe(1);
    expect(requests("/bank/papers?subject=politics")).toBe(1);
  });

  it("同一道题再点一次不再请求详情", async () => {
    await render(true);
    await type("求极限");
    const hit = () =>
      [...document.body.querySelectorAll("button")].find((item) =>
        item.textContent?.includes("2016 数学二 第 1 题"),
      );

    await act(async () => hit()?.click());
    await flush();
    expect(requests("/bank/questions/math2-2016-1")).toBe(1);

    await act(async () => hit()?.click());
    await flush();

    expect(requests("/bank/questions/math2-2016-1")).toBe(1);
  });

  it("刷新失败时保留已经显示的列表，只给一句提示", async () => {
    await render();
    act(() => tab("试卷")?.click());
    await flush();
    expect(document.querySelectorAll(".bank-paper-years button")).toHaveLength(1);

    // 缓存过期 / 换后端之后再打开：请求会失败，但上一次的列表还在。
    bankCache.clear();
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("{}", { status: 500 })));
    await open(false);
    await open(true);

    expect(document.querySelectorAll(".bank-paper-years button")).toHaveLength(1);
    expect(document.body.textContent).toContain("题库读不出来");
  });
});

describe("题目标记和薄弱点推荐", () => {
  const markButtons = () => [...document.body.querySelectorAll<HTMLButtonElement>(".bank-mark")];
  const star = () => markButtons()[0];
  const unsure = () => markButtons()[1];

  /** 先搜一道题再打开它：练习页的题从搜索或「随机一题」进来。 */
  async function openQuestion() {
    await render(true);
    await type("求极限");
    const hit = [...document.body.querySelectorAll("button")].find((item) =>
      item.textContent?.includes("2016 数学二 第 1 题"),
    );
    await act(async () => hit?.click());
    await flush();
  }

  it("打开时取一次标记，已经标的题在操作条上是按下的", async () => {
    markState = { "math2-2016-1": "star" };
    await openQuestion();

    expect(requests("/bank/marks")).toBeGreaterThanOrEqual(1);
    expect(star()?.getAttribute("aria-pressed")).toBe("true");
    expect(unsure()?.getAttribute("aria-pressed")).toBe("false");
  });

  it("点收藏就把这道题标上，再点一次取消", async () => {
    await openQuestion();
    expect(star()?.getAttribute("aria-pressed")).toBe("false");

    await act(async () => star()?.click());
    await flush();
    expect(puts).toEqual(["math2-2016-1:star"]);
    expect(star()?.getAttribute("aria-pressed")).toBe("true");

    await act(async () => star()?.click());
    await flush();
    expect(puts).toEqual(["math2-2016-1:star", "math2-2016-1:null"]);
    expect(star()?.getAttribute("aria-pressed")).toBe("false");
  });

  it("「不确定」是另一个标记，一题只留一个", async () => {
    await openQuestion();

    await act(async () => unsure()?.click());
    await flush();

    expect(puts).toEqual(["math2-2016-1:unsure"]);
    expect(markState).toEqual({ "math2-2016-1": "unsure" });
    expect(unsure()?.getAttribute("aria-pressed")).toBe("true");
    expect(star()?.getAttribute("aria-pressed")).toBe("false");
  });

  it("打开「推荐：我的薄弱点」后按掌握度挑题并写出口径", async () => {
    await render();
    const toggle = document.body.querySelector<HTMLButtonElement>(".bank-weak .ant-switch");
    expect(toggle).not.toBeNull();

    await act(async () => toggle?.click());
    await flush();

    expect(calls.some((url) => url.includes("/bank/recommend"))).toBe(true);
    expect(document.body.textContent).toContain("按你的薄弱和到期考点挑题：极限");
    // 自己不参与挑题的筛选置灰。
    expect(
      document.body.querySelector('.bank-filter-row .ant-select')?.className,
    ).toContain("ant-select-disabled");
  });

  it("没有做题记录时说明是随机挑的", async () => {
    recommendReply = { questions: [question], topics: [], fallback: true };
    await render();

    await act(async () => document.body.querySelector<HTMLButtonElement>(".bank-weak .ant-switch")?.click());
    await flush();

    expect(document.body.textContent).toContain("还没有足够记录，已随机挑题");
  });
});

describe("题目页的草稿纸", () => {
  async function openQuestion() {
    await render();
    await act(async () => document.body.querySelector<HTMLButtonElement>(".bank-weak .ant-switch")?.click());
    await flush();
  }

  const boardButton = () =>
    document.body.querySelector<HTMLButtonElement>('.bank-tools button[aria-label="打开草稿纸"]');

  it("练习页的题目页能打开草稿纸，收起后回到题目", async () => {
    await openQuestion();
    expect(boardButton()).not.toBeNull();

    await act(async () => boardButton()?.click());
    expect(document.body.querySelector(".draft-board")?.textContent).toContain("练习 · 草稿");

    const close = [...document.body.querySelectorAll<HTMLButtonElement>(".draft-board button")].find((item) =>
      item.textContent?.includes("收起"),
    );
    await act(async () => close?.click());
    expect(document.body.querySelector(".draft-board")).toBeNull();
  });

  it("关掉抽屉时草稿也收起来", async () => {
    await openQuestion();
    await act(async () => boardButton()?.click());
    expect(document.body.querySelector(".draft-board")).not.toBeNull();

    await act(async () => root.render(<AntApp><BankPanel open={false} onClose={() => {}} onAsk={() => {}} /></AntApp>));
    await flush();
    expect(document.body.querySelector(".draft-board")).toBeNull();
  });
});
