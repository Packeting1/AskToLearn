import type { LocalAction } from "./actions";
import type { Capabilities } from "./api";
import { type FetchLike, backendFetch, getConfig } from "./backend";
import { call } from "./http";

export interface Concept {
  name: string;
  display: string;
  attempts: number;
  correct: number;
  streak: number;
  last_at: string;
  due_at: string;
  stability: number;
  /** 此刻还记得的概率，0–1。 */
  retrievability: number;
}

export interface ProfileItem {
  key: string;
  label: string;
  value: string | null;
  updated_at: string | null;
}

/** 「我的学习」的三个页签；个人资料里的错题本入口直接落到第二个。 */
export type LearningTab = "learning" | "mistakes" | "plan";

export interface LearningView {
  due: Concept[];
  weak: Concept[];
  recent: Concept[];
  stats: { attempts: number; correct: number; concepts: number };
  profile: ProfileItem[];
  exam_days_left: number | null;
  /** 到期知识点总数（`due` 只有前 20 条）；旧后端没有这个字段。 */
  due_total?: number;
}

export type NoteKind = "habit" | "confusion" | "other";

export interface Note {
  id: number;
  text: string;
  created_at: string;
  kind: NoteKind;
}

export const NOTE_KINDS: { kind: NoteKind; label: string }[] = [
  { kind: "habit", label: "做题习惯" },
  { kind: "confusion", label: "卡点" },
  { kind: "other", label: "其他" },
];

/** 开场白里列出的到期知识点个数，再多就读不完了。 */
const REVIEW_NAMES = 3;
const MAX_STARTERS = 3;
export const PLAN_PROMPT = "帮我制定学习计划：今天做什么、这个月要完成什么，再排一下接下来两周。";
export const BANK_PROMPT = "从题库里挑一道我薄弱考点的真题考我。";

const backendRequest = backendFetch(getConfig);

export async function fetchLearning(
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<LearningView> {
  return (await call(request, "/learning", "GET", undefined, signal)).json();
}

export async function fetchNotes(
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<Note[]> {
  const body = (await (await call(request, "/memory", "GET", undefined, signal)).json()) as {
    notes: Note[];
  };
  return body.notes;
}

export interface AddedConcept {
  name: string;
  display: string;
  /** false：这个知识点早就有了，只是复习提前到了现在。 */
  created: boolean;
}

export async function addConcept(
  name: string,
  request: FetchLike = backendRequest,
): Promise<AddedConcept> {
  return (await call(request, "/learning/concepts", "POST", { name })).json();
}

export async function deleteConcept(name: string, request: FetchLike = backendRequest) {
  await call(request, `/learning/concepts/${encodeURIComponent(name)}`, "DELETE");
}

/** 空字符串表示清除这一项。 */
export async function saveProfile(key: string, value: string, request: FetchLike = backendRequest) {
  await call(request, `/learning/profile/${key}`, "PUT", { value });
}

export async function addNote(text: string, kind: NoteKind, request: FetchLike = backendRequest) {
  await call(request, "/memory", "POST", { text, kind });
}

/** `kind` 省略表示不改分类。 */
export async function updateNote(
  id: number,
  text: string,
  kind?: NoteKind,
  request: FetchLike = backendRequest,
) {
  await call(request, `/memory/${id}`, "PATCH", { text, kind });
}

export async function deleteNote(id: number, request: FetchLike = backendRequest) {
  await call(request, `/memory/${id}`, "DELETE");
}

export async function clearNotes(request: FetchLike = backendRequest) {
  await call(request, "/memory", "DELETE");
}

export interface ProfileCard {
  /** 头像上的一个字。 */
  initial: string;
  title: string;
  subtitle: string;
}

/** 设置顶部和侧栏底部的个人资料行用的是同一份摘要。 */
export function profileCard(goal: string | null, examDaysLeft: number | null): ProfileCard {
  const text = goal?.trim() ?? "";
  return {
    initial: text ? [...text][0] : "我",
    title: text || "设置个人资料",
    subtitle:
      examDaysLeft !== null && examDaysLeft >= 0
        ? `距考试还有 ${examDaysLeft} 天`
        : "填一下目标院校和考试日期",
  };
}

export function dueTotal(view: Pick<LearningView, "due" | "due_total">): number {
  return view.due_total ?? view.due.length;
}

export function accuracyPercent(concept: Pick<Concept, "attempts" | "correct">): number {
  return concept.attempts === 0 ? 0 : Math.round((concept.correct / concept.attempts) * 100);
}

/** 按本地日历日数，不按 24 小时数：昨晚到期的，今早就该说"已逾期 1 天"。 */
function localDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

/** 下次复习的相对时间：已经到期（含今天）都说"今天到期"，更早的才说逾期。 */
export function dueLabel(dueAt: string, now: Date = new Date()): string {
  const days = localDay(new Date(dueAt)) - localDay(now);
  if (days < 0) return `已逾期 ${-days} 天`;
  if (days === 0) return "今天到期";
  if (days === 1) return "明天";
  return `${days} 天后`;
}

export function reviewPrompt(names: string[]): string {
  return `复习一下这些到期的知识点：${names.slice(0, REVIEW_NAMES).join("、")}。请逐个出题检验，一次一道。`;
}

/** 发一句话开聊，或者去界面上某个入口（模拟考）。 */
export type Starter = { label: string; text: string } | { label: string; open: LocalAction };

/** 欢迎页的起手按钮：只给当下确实能做的事。真题相关的排在计划之后，挤掉泛泛的「考我一道题」。 */
export function starters(
  capabilities: Pick<Capabilities, "learning" | "quiz" | "bank">,
  dueNames: string[],
  hasConfusion: boolean,
  dueCount = dueNames.length,
  needsPlan = false,
  /** 欢迎页顶部已经有「开始复习」时，不再重复放一颗复习按钮。 */
  omitReview = false,
): Starter[] {
  const result: Starter[] = [];
  if (capabilities.learning && dueCount > 0 && !omitReview) {
    result.push({ label: `复习到期的 ${dueCount} 个知识点`, text: reviewPrompt(dueNames) });
  }
  if (capabilities.learning && needsPlan) result.push({ label: "制定学习计划", text: PLAN_PROMPT });
  if (capabilities.bank) {
    result.push({ label: "刷一道真题", text: BANK_PROMPT });
    result.push({ label: "做一套模拟考", open: "open_exam" });
  }
  if (capabilities.learning && hasConfusion) {
    result.push({ label: "讲讲我没搞懂的", text: "讲讲我之前没搞懂的地方，挑一个最要紧的。" });
  }
  if (capabilities.quiz) result.push({ label: "考我一道题", text: "考我一道题。" });
  return result.slice(0, MAX_STARTERS);
}
