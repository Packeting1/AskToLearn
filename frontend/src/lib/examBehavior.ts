/** 考场上每道题的作答过程：停留、什么时候开始写、改了什么、用没用车稿画板。
 *
 * 只记数字和选择，不记学生写的文字本身；这些数据随作答一起交给后端，
 * 交卷后由模型写一段行为观察。纯逻辑，不碰 DOM，便于单测。
 */

export interface ChoiceChange {
  at_ms: number;
  /** 改成了什么；`null` 表示清空。 */
  choice: number | number[] | null;
}

export interface TextChange {
  at_ms: number;
  length: number;
  /** 改到这里时的内容（截断），让观察能看出学生怎么改的。 */
  text?: string;
}

export interface QuestionBehavior {
  view_ms: number;
  /** 第一次动笔距第一次看到题目的时间；一直没写就是 null。 */
  first_input_ms: number | null;
  /** 第一次动笔到最后一次动笔之间的时间。 */
  input_ms: number;
  edits: number;
  choice_changes: ChoiceChange[];
  text_changes: TextChange[];
  focus_away: number;
  board_used: boolean;
  board_strokes: number;
  board_ms: number;
}

const MAX_CHOICE_CHANGES = 100;
const MAX_TEXT_CHANGES = 40;
const TEXT_PREVIEW_CHARS = 300;

interface Entry {
  activeSince: number | null;
  view: number;
  firstSeen: number | null;
  firstInput: number | null;
  lastInput: number | null;
  edits: number;
  choiceChanges: ChoiceChange[];
  textChanges: TextChange[];
  currentText: string | null;
  focusAway: number;
  boardUsed: boolean;
  boardStrokes: number;
  boardMs: number;
}

function blank(): Entry {
  return {
    activeSince: null,
    view: 0,
    firstSeen: null,
    firstInput: null,
    lastInput: null,
    edits: 0,
    choiceChanges: [],
    textChanges: [],
    currentText: null,
    focusAway: 0,
    boardUsed: false,
    boardStrokes: 0,
    boardMs: 0,
  };
}

export class ExamBehaviorRecorder {
  private entries = new Map<string, Entry>();

  private entry(questionId: string): Entry {
    let value = this.entries.get(questionId);
    if (!value) {
      value = blank();
      this.entries.set(questionId, value);
    }
    return value;
  }

  /** 看到这道题（切到它、回到前台）。重复调用不会重复计时。 */
  enter(questionId: string, now: number): void {
    const entry = this.entry(questionId);
    if (entry.activeSince !== null) return;
    entry.activeSince = now;
    entry.firstSeen ??= now;
  }

  /** 离开这道题（切题、切出窗口、交卷）。 */
  leave(questionId: string, now: number): void {
    const entry = this.entries.get(questionId);
    if (!entry || entry.activeSince === null) return;
    entry.view += Math.max(0, Math.round(now - entry.activeSince));
    entry.activeSince = null;
  }

  /** 窗口切到后台：算一次「离开」，回来再 `enter`。 */
  focusAway(questionId: string, now: number): void {
    const entry = this.entries.get(questionId);
    if (!entry || entry.activeSince === null) return;
    entry.focusAway += 1;
    this.leave(questionId, now);
  }

  choice(questionId: string, choice: number | number[], now: number): void {
    const entry = this.touch(questionId, now);
    if (entry.choiceChanges.length >= MAX_CHOICE_CHANGES) entry.choiceChanges.shift();
    entry.choiceChanges.push({ at_ms: Math.max(0, Math.round(now - (entry.firstSeen ?? now))), choice });
  }

  text(questionId: string, text: string, now: number): void {
    const entry = this.touch(questionId, now);
    entry.currentText = text;
  }

  image(questionId: string, now: number): void {
    this.touch(questionId, now);
  }

  /** 给这道题记一次草稿画板使用；`strokes` 是这一屏的总笔数，`ms` 是这次实际画的时间。 */
  board(questionId: string, strokes: number, ms: number): void {
    const entry = this.entry(questionId);
    entry.boardUsed = true;
    entry.boardStrokes = Math.max(entry.boardStrokes, strokes);
    entry.boardMs += Math.max(0, Math.round(ms));
  }

  has(questionId: string): boolean {
    return this.entries.has(questionId);
  }

  ids(): string[] {
    return [...this.entries.keys()];
  }

  /** 当前快照；正在看的题把这一段停留也算进去（不结束它）。 */
  value(questionId: string, now: number): QuestionBehavior | null {
    const entry = this.entries.get(questionId);
    if (!entry) return null;
    this.recordText(entry, now);
    const open = entry.activeSince === null ? 0 : Math.max(0, Math.round(now - entry.activeSince));
    const firstInput = entry.firstInput;
    const lastInput = entry.lastInput;
    return {
      view_ms: entry.view + open,
      first_input_ms:
        firstInput === null || entry.firstSeen === null
          ? null
          : Math.max(0, Math.round(firstInput - entry.firstSeen)),
      input_ms:
        firstInput === null || lastInput === null ? 0 : Math.max(0, Math.round(lastInput - firstInput)),
      edits: entry.edits,
      choice_changes: entry.choiceChanges,
      text_changes: entry.textChanges,
      focus_away: entry.focusAway,
      board_used: entry.boardUsed,
      board_strokes: entry.boardStrokes,
      board_ms: entry.boardMs,
    };
  }

  private touch(questionId: string, now: number): Entry {
    const entry = this.entry(questionId);
    entry.firstSeen ??= now;
    entry.firstInput ??= now;
    entry.lastInput = now;
    entry.edits += 1;
    return entry;
  }

  /** 文字变化按保存节奏留快照：每敲一个字就存一整段会让上报太大。 */
  private recordText(entry: Entry, now: number): void {
    const current = entry.currentText;
    if (current === null) return;
    const last = entry.textChanges[entry.textChanges.length - 1];
    if (last && last.text === current.slice(0, TEXT_PREVIEW_CHARS)) return;
    if (entry.textChanges.length >= MAX_TEXT_CHANGES) entry.textChanges.shift();
    const atMs = Math.max(0, Math.round(now - (entry.firstSeen ?? now)));
    entry.textChanges.push({
      at_ms: atMs,
      length: current.length,
      text: current.slice(0, TEXT_PREVIEW_CHARS),
    });
  }
}
