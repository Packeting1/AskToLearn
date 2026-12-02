import { describe, expect, it } from "vitest";

import { ExamBehaviorRecorder } from "./examBehavior";

describe("ExamBehaviorRecorder", () => {
  it("累加每道题的停留时间，正在看的题也算进去", () => {
    const recorder = new ExamBehaviorRecorder();
    recorder.enter("q1", 1_000);
    recorder.leave("q1", 4_000);
    recorder.enter("q1", 6_000);
    expect(recorder.value("q1", 8_000)?.view_ms).toBe(5_000);
    // 还没离开 q1，再问一次不会重复计时。
    expect(recorder.value("q1", 9_000)?.view_ms).toBe(6_000);
    recorder.leave("q1", 10_000);
    expect(recorder.value("q1", 99_000)?.view_ms).toBe(7_000);
  });

  it("记下什么时候才开始写、写到最后用了多久、改了几次", () => {
    const recorder = new ExamBehaviorRecorder();
    recorder.enter("q1", 1_000);
    recorder.choice("q1", 0, 6_000);
    recorder.choice("q1", [0, 2], 8_000);
    recorder.text("q1", "先这样", 10_000);
    const value = recorder.value("q1", 12_000);
    expect(value?.first_input_ms).toBe(5_000);
    expect(value?.input_ms).toBe(4_000);
    expect(value?.edits).toBe(3);
    // 选项的变化轨迹完整保留，能看出改成了什么。
    expect(value?.choice_changes).toEqual([
      { at_ms: 5_000, choice: 0 },
      { at_ms: 7_000, choice: [0, 2] },
    ]);
  });

  it("文字按保存节奏留快照，同样的内容不重复记", () => {
    const recorder = new ExamBehaviorRecorder();
    recorder.enter("q1", 0);
    recorder.text("q1", "第一版", 1_000);
    expect(recorder.value("q1", 2_000)?.text_changes).toEqual([
      { at_ms: 2_000, length: 3, text: "第一版" },
    ]);
    // 没有新内容变化时，再取快照也不多一条。
    expect(recorder.value("q1", 3_000)?.text_changes).toHaveLength(1);
    recorder.text("q1", "第二版改长一点", 4_000);
    const changes = recorder.value("q1", 5_000)?.text_changes ?? [];
    expect(changes).toHaveLength(2);
    expect(changes[1]).toMatchObject({ length: 7, text: "第二版改长一点" });
  });

  it("切到后台算离开并且计一次离开次数", () => {
    const recorder = new ExamBehaviorRecorder();
    recorder.enter("q1", 0);
    recorder.focusAway("q1", 3_000);
    expect(recorder.value("q1", 5_000)).toMatchObject({ view_ms: 3_000, focus_away: 1 });
    recorder.enter("q1", 5_000);
    expect(recorder.value("q1", 6_000)?.view_ms).toBe(4_000);
  });

  it("草稿画板的笔数和时间记在打开它时那道题上", () => {
    const recorder = new ExamBehaviorRecorder();
    recorder.enter("q1", 0);
    recorder.board("q1", 12, 20_000);
    recorder.board("q1", 18, 5_000);
    const value = recorder.value("q1", 30_000);
    expect(value?.board_used).toBe(true);
    expect(value?.board_strokes).toBe(18);
    expect(value?.board_ms).toBe(25_000);
    // 别的题不受影响。
    expect(recorder.value("q2", 30_000)).toBeNull();
  });

  it("没有动过的题也留着，用来观察看了多久才跳过", () => {
    const recorder = new ExamBehaviorRecorder();
    recorder.enter("q1", 0);
    recorder.leave("q1", 7_000);
    expect(recorder.ids()).toEqual(["q1"]);
    expect(recorder.value("q1", 9_000)).toMatchObject({
      view_ms: 7_000,
      first_input_ms: null,
      edits: 0,
    });
  });
});
