import { ensureOk } from "./api";
import { type FetchLike, backendFetch, getConfig } from "./backend";
import { call } from "./learning";

export type SurveyStatus = "none" | "partial" | "done";
export type QuestionKind = "single" | "multi" | "scale" | "text" | "date";
export type SectionKind = "basics" | "foundation" | "subject";

export interface SurveyQuestion {
  id: string;
  text: string;
  kind: QuestionKind;
  options?: string[] | null;
  hint?: string | null;
  profile_key?: string | null;
  topic?: string | null;
}

export interface SurveySection {
  id: string;
  title: string;
  kind: SectionKind;
  subject: string | null;
  /** `static` 是静态大纲，`ai` 是模型按大纲细化的题目。 */
  source: "static" | "ai";
  questions: SurveyQuestion[];
}

export interface SurveyView {
  status: SurveyStatus;
  updated_at: string | null;
  sections: SurveySection[];
  /** qid → 答案；没答的题不在里面。 */
  answers: Record<string, unknown>;
}

/** 和后端的 `SCALE_LABELS` 顺序一致：0 没学过 … 4 能讲给别人听。 */
export const SCALE_LABELS = ["没学过", "学过没掌握", "一般", "熟练", "能讲给别人听"] as const;

export const MAX_TEXT_ANSWER = 200;
/** 改动到发出请求之间的等待；防抖，免得每敲一个字就写一次库。 */
export const SAVE_DELAY_MS = 800;

export const BASICS_SUBJECTS_KEY = "basics-subjects";
export const FOUNDATION_SUBJECT = "基础数学";

/** 问卷更新后让 AI 重新看一遍画像、自评和做题记录。 */
export const SURVEY_PROMPT =
  "我刚更新了个人调查问卷：目标、报考科目和各科的自评都变了。请结合这份自评、我的做题记录和已有的画像，重新判断我的薄弱环节，并据此调整接下来的学习重点和学习计划。";

const backendRequest = backendFetch(getConfig);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 后端没有问卷接口（旧版本 404、记忆没开 501）时返回 undefined。 */
async function optional<T>(
  path: string,
  request: FetchLike,
  signal?: AbortSignal,
): Promise<T | undefined> {
  const response = await request(path, { signal });
  if (response.status === 404 || response.status === 501) return undefined;
  return (await ensureOk(response)).json();
}

export async function fetchSurvey(
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<SurveyView | undefined> {
  return optional<SurveyView>("/survey", request, signal);
}

export async function saveAnswers(
  answers: Record<string, unknown>,
  request: FetchLike = backendRequest,
): Promise<SurveyView | undefined> {
  return (await call(request, "/survey/answers", "PUT", { answers })).json();
}

export async function createSection(
  subject: string,
  regenerate = false,
  request: FetchLike = backendRequest,
): Promise<SurveySection | undefined> {
  const body = (await (
    await call(request, "/survey/sections", "POST", { subject, regenerate })
  ).json()) as { section?: SurveySection };
  return body.section;
}

export async function clearSurvey(request: FetchLike = backendRequest): Promise<void> {
  await call(request, "/survey", "DELETE");
}

/** 只清这一科的答案，题目留着。 */
export async function clearSectionAnswers(
  id: string,
  request: FetchLike = backendRequest,
): Promise<void> {
  await call(request, `/survey/sections/${encodeURIComponent(id)}`, "DELETE");
}

function isIndex(value: unknown, size: number): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < size;
}

/**
 * 把控件里的值收拾成能发给后端的形式：`null` 是清掉这一题，`undefined` 是这个值根本不该发。
 * 后端整批校验，所以发之前先挡掉明显不合格的（输入框没填完的日期之类）。
 */
export function cleanAnswer(question: SurveyQuestion, value: unknown): unknown | undefined {
  const choices = question.options ?? [];
  if (value === null) return null;
  switch (question.kind) {
    case "scale":
      return isIndex(value, SCALE_LABELS.length) ? value : undefined;
    case "single":
      return isIndex(value, choices.length) ? value : undefined;
    case "multi": {
      if (!Array.isArray(value)) return undefined;
      const picked = [...new Set(value)].sort((left, right) => left - right);
      if (picked.length === 0) return null;
      return picked.every((item) => isIndex(item, choices.length)) ? picked : undefined;
    }
    case "text": {
      if (typeof value !== "string") return undefined;
      const text = value.trim();
      if (text.length > MAX_TEXT_ANSWER) return undefined;
      return text || null;
    }
    case "date":
      return typeof value === "string" && DATE_RE.test(value) ? value : undefined;
  }
}

export function isAnswered(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim() !== "";
  return true;
}

/** 已填题数 / 总题数，给进度条用。 */
export function progressOf(view: SurveyView): { answered: number; total: number } {
  let answered = 0;
  let total = 0;
  for (const section of view.sections) {
    for (const question of section.questions) {
      total += 1;
      if (isAnswered(view.answers[question.id])) answered += 1;
    }
  }
  return { answered, total };
}

/** 基本情况的选项写的是「408（计算机学科专业基础）」，这里换回科目。 */
export function subjectOfOption(text: string): string | undefined {
  return ["基础数学", "数学二", "英语二", "政治", "408"].find((key) => text.trim().startsWith(key));
}

/**
 * 第二步要给哪些科目出卡片：报考的科目在前，已经生成过的接着，最后总是给一张「基础数学」
 * （初高中底子，选考科目里没有它，但补基础也得能填）。
 */
export function surveySubjects(view: SurveyView): string[] {
  const basics = view.sections.find((section) => section.kind === "basics");
  const picked = basics?.questions.find((question) => question.id === BASICS_SUBJECTS_KEY);
  const subjects: string[] = [];
  const add = (subject: string | undefined) => {
    if (subject && !subjects.includes(subject)) subjects.push(subject);
  };
  const value = view.answers[BASICS_SUBJECTS_KEY];
  if (Array.isArray(value)) {
    for (const index of value) {
      add(typeof index === "number" ? subjectOfOption(picked?.options?.[index] ?? "") : undefined);
    }
  }
  for (const section of view.sections) {
    if (section.kind !== "basics") add(section.subject ?? undefined);
  }
  add(FOUNDATION_SUBJECT);
  return subjects;
}

export function sectionOf(view: SurveyView, subject: string): SurveySection | undefined {
  return view.sections.find((section) => section.kind !== "basics" && section.subject === subject);
}

export function statusLabel(status: SurveyStatus | undefined): string {
  if (status === undefined) return "不可用";
  if (status === "done") return "已完成";
  return status === "partial" ? "填了一部分" : "还没填";
}

/** 首启自动弹问卷：登记过"以后再说"就不再打扰，之后只能自己从设置或个人资料里进。 */
export function shouldAutoOpen(
  learning: boolean,
  status: SurveyStatus | undefined,
  dismissed: boolean,
): boolean {
  return learning && status === "none" && !dismissed;
}
