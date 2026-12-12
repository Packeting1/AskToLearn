import { describe, expect, it } from "vitest";

import {
  type ActiveChild,
  type OverlaysState,
  escapeAction,
  focusReturn,
  initialOverlays,
  isModal,
  isOverlay,
  reduceOverlays,
  sheetBack,
  topLayer,
} from "./useOverlays";

const child: ActiveChild = {
  id: "child-1",
  messages: [],
  contextCount: 3,
  anchor: { kind: "message", messageId: "m1", quote: "这段话" },
  parentId: "main",
};

const file = new File(["x"], "真题.pdf", { type: "application/pdf" });

/** 把一串动作依次喂给状态机。 */
function run(...actions: Parameters<typeof reduceOverlays>[1][]): OverlaysState {
  return actions.reduce(reduceOverlays, initialOverlays());
}

describe("打开和关闭浮层", () => {
  it("面板只有一页，关掉就没有了", () => {
    const settings = run({ type: "sheet:open", sheet: { view: "settings" } });
    expect(settings.sheet).toEqual({ view: "settings" });
    expect(reduceOverlays(settings, { type: "sheet:close" }).sheet).toBeUndefined();
  });

  it("打开子会话时收起放大状态，关掉也回到抽屉大小", () => {
    const opened = run({ type: "child:open", child });
    expect(opened.child).toEqual(child);
    expect(opened.childExpanded).toBe(false);

    const expanded = reduceOverlays(opened, { type: "child:expand", expanded: true });
    expect(expanded.childExpanded).toBe(true);
    expect(reduceOverlays(expanded, { type: "child:close" })).toMatchObject({
      child: undefined,
      childExpanded: false,
    });
  });

  it("子会话的消息只写回同一个子会话", () => {
    const opened = run({ type: "child:open", child });
    const written = reduceOverlays(opened, {
      type: "child:messages",
      id: child.id,
      messages: [{ id: "a", role: "user", parts: [{ type: "text", text: "问" }] }],
    });
    expect(written.child?.messages).toHaveLength(1);
    // 晚到的、别的子会话的消息不能盖掉现在这个。
    expect(reduceOverlays(written, { type: "child:messages", id: "别的", messages: [] })).toBe(
      written,
    );
  });

  it("阅读器和画板互斥，阅读器每打开一次换一份", () => {
    const board = run({ type: "board:open" });
    expect(board.board).toBe(true);

    const reader = reduceOverlays(board, { type: "reader:open", file });
    expect(reader.board).toBe(false);
    expect(reader.reader).toEqual({ file, key: 1 });

    // 再打开一次（重新选同一个文件）也算新的一份。
    const again = reduceOverlays(reader, { type: "reader:open", file });
    expect(again.reader?.key).toBe(2);

    const back = reduceOverlays(again, { type: "board:open" });
    expect(back.reader).toBeUndefined();
    expect(back.board).toBe(true);
    expect(reduceOverlays(back, { type: "board:close" }).board).toBe(false);
  });

  it("抽屉一次只留一个，打开抽屉会把面板收起来，面板也盖过抽屉", () => {
    const learning = run({ type: "drawer:open", name: "learning" });
    expect(learning.drawers).toEqual({
      sidebar: false,
      learning: true,
      notebook: false,
      bank: false,
      library: false,
    });

    const bank = reduceOverlays(learning, { type: "drawer:open", name: "bank" });
    expect(bank.drawers.learning).toBe(false);
    expect(bank.drawers.bank).toBe(true);

    const settings = reduceOverlays(bank, { type: "sheet:open", sheet: { view: "settings" } });
    expect(settings.drawers).toEqual({
      sidebar: false,
      learning: false,
      notebook: false,
      bank: false,
      library: false,
    });

    const learningAgain = reduceOverlays(settings, { type: "drawer:open", name: "learning" });
    expect(learningAgain.sheet).toBeUndefined();
    expect(learningAgain.drawers.learning).toBe(true);

    expect(
      reduceOverlays(learningAgain, { type: "drawer:close", name: "learning" }).drawers.learning,
    ).toBe(false);
  });

  it("换会话收起侧栏抽屉、子会话、画板、阅读器，右侧的抽屉和面板不动", () => {
    const open: OverlaysState = {
      ...initialOverlays(),
      drawers: { sidebar: true, learning: false, notebook: true, bank: false, library: false },
      board: true,
      child,
      childExpanded: true,
      sheet: { view: "profile" },
    };
    const reset = reduceOverlays(open, { type: "views:reset" });
    expect(reset).toMatchObject({
      sheet: { view: "profile" },
      board: false,
      child: undefined,
      childExpanded: false,
      reader: undefined,
    });
    expect(reset.drawers).toEqual({
      sidebar: false,
      learning: false,
      notebook: true,
      bank: false,
      library: false,
    });
  });

  it("打开问卷时把面板和抽屉收起来", () => {
    const state = run(
      { type: "drawer:open", name: "notebook" },
      { type: "sheet:open", sheet: { view: "settings" } },
      { type: "survey:open" },
    );
    expect(state.survey).toBe(true);
    expect(state.sheet).toBeUndefined();
    expect(state.drawers.notebook).toBe(false);
    expect(reduceOverlays(state, { type: "survey:close" }).survey).toBe(false);
  });
});

describe("面板的返回栈", () => {
  it("个人资料 → 答题记录 → 返回，原来的定位和来路都还在", () => {
    const profile = run({
      type: "sheet:open",
      sheet: { view: "profile", focus: "memory", from: "settings" },
    });
    const answers = reduceOverlays(profile, { type: "sheet:forward", view: "answers" });
    expect(answers.sheet).toEqual({
      view: "answers",
      back: { focus: "memory", from: "settings" },
    });

    const back = reduceOverlays(answers, { type: "sheet:back" });
    expect(back.sheet).toEqual({ view: "profile", focus: "memory", from: "settings" });

    // 从设置进来的个人资料，再退一层回到设置；设置没有上一层，再退就关掉。
    expect(reduceOverlays(back, { type: "sheet:back" }).sheet).toEqual({ view: "settings" });
    expect(
      reduceOverlays(reduceOverlays(back, { type: "sheet:back" }), { type: "sheet:back" }).sheet,
    ).toBeUndefined();
  });

  it("试卷历史同样回到个人资料；从侧栏进来的个人资料没有再上一层", () => {
    const profile = run({ type: "sheet:open", sheet: { view: "profile" } });
    const exams = reduceOverlays(profile, { type: "sheet:forward", view: "exams" });
    expect(exams.sheet).toMatchObject({ view: "exams" });
    expect(reduceOverlays(exams, { type: "sheet:back" }).sheet).toEqual({ view: "profile" });
    expect(sheetBack({ view: "profile" })).toBeUndefined();
    expect(sheetBack({ view: "answers" })).toEqual({ view: "profile" });
    expect(sheetBack(undefined)).toBeUndefined();
  });

  it("答题记录的上一页就算本来没记来路，也是个人资料", () => {
    expect(sheetBack({ view: "answers", back: { from: "settings" } })).toEqual({
      view: "profile",
      from: "settings",
    });
  });
});

describe("Esc 的次序", () => {
  const board = (extra: Partial<OverlaysState> = {}) =>
    ({ ...initialOverlays(), board: true, ...extra }) satisfies OverlaysState;

  it("阅读器先关，然后全屏画板退回侧边，侧边画板最后关", () => {
    expect(escapeAction(board({ reader: { file, key: 1 } }))).toBe("reader");
    expect(escapeAction(board(), { boardFull: true })).toBe("board-side");
    expect(escapeAction(board())).toBe("board-close");
    expect(escapeAction(initialOverlays())).toBe("none");
  });

  it("面板、问卷、子会话在上面时，App 不抢 Esc", () => {
    expect(escapeAction(board({ sheet: { view: "settings" } }))).toBe("none");
    expect(escapeAction(board({ survey: true }))).toBe("none");
    // 首启自动弹的问卷不在状态里，但同样挡在画板上面。
    expect(escapeAction(board(), { surveyVisible: true })).toBe("none");
    expect(escapeAction(board({ child }))).toBe("none");
    expect(escapeAction(board({ sheet: { view: "profile" } }), { boardFull: true })).toBe("none");
  });
});

describe("叠放次序", () => {
  it("按样式里的 z-index 排：画板 < 阅读器 < 全屏画板 < 面板 < 问卷 < 子会话", () => {
    const state: OverlaysState = {
      ...initialOverlays(),
      board: true,
      sheet: { view: "settings" },
      survey: true,
      child,
    };
    expect(topLayer(state)).toBe("child");
    expect(topLayer({ ...state, child: undefined })).toBe("survey");
    expect(topLayer({ ...state, child: undefined, survey: false })).toBe("sheet");
    expect(topLayer({ ...state, child: undefined, survey: false, sheet: undefined })).toBe("board");
    expect(
      topLayer({ ...state, child: undefined, survey: false, sheet: undefined, reader: { file, key: 1 } }),
    ).toBe("reader");
    expect(topLayer(initialOverlays())).toBeUndefined();
  });
});

describe("modalOpen 与 overlayOpen", () => {
  it("整屏面板、子会话、问卷算面板，阅读器和画板算浮层", () => {
    expect(isModal(initialOverlays())).toBe(false);
    expect(isOverlay(initialOverlays())).toBe(false);

    expect(isModal(run({ type: "sheet:open", sheet: { view: "settings" } }))).toBe(true);
    expect(isModal(run({ type: "child:open", child }))).toBe(true);
    expect(isModal(run({ type: "survey:open" }))).toBe(true);
    // 首启自动弹出来的那次也要算进去，否则 Esc 会连下面的画板一起关掉。
    expect(isModal(initialOverlays(), { surveyVisible: true })).toBe(true);

    expect(isModal(run({ type: "drawer:open", name: "learning" }))).toBe(false);
    expect(isOverlay(run({ type: "board:open" }))).toBe(true);
    expect(isOverlay(run({ type: "reader:open", file }))).toBe(true);
    expect(isOverlay(run({ type: "board:open" }, { type: "reader:open", file }))).toBe(true);
    expect(isModal(run({ type: "board:open" }, { type: "survey:open" }))).toBe(true);
  });
});

describe("关掉之后焦点还给谁", () => {
  const board = { ...initialOverlays(), board: true };
  const reader = { ...initialOverlays(), reader: { file, key: 1 } };

  it("画板还给画板按钮，阅读器还给文件按钮", () => {
    expect(focusReturn(board, initialOverlays())).toBe("board");
    expect(focusReturn(reader, initialOverlays())).toBe("file");
    // 两块一起关时按原来的次序：阅读器优先。
    expect(focusReturn({ ...board, ...reader }, initialOverlays())).toBe("file");
  });

  it("还开着、本来就没开、只是普通状态变化都不动焦点", () => {
    expect(focusReturn(board, board)).toBeUndefined();
    expect(focusReturn(initialOverlays(), initialOverlays())).toBeUndefined();
    expect(focusReturn(undefined, initialOverlays())).toBeUndefined();
  });
});
