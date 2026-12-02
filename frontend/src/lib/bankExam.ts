import { ensureOk } from "./api";
import { type BankQuestion, type BankSection, type Subject, kindLabel, letters, subjectLabel } from "./bank";
import { type FetchLike, backendFetch, getConfig } from "./backend";
import type { QuestionBehavior } from "./examBehavior";
import { call, getJson } from "./http";

export type ExamKind = "real" | "simulated";
export type ExamStatus = "in_progress" | "submitted" | "graded";

/** 组卷依据，`GET /bank/exams/{id}` 原样返回；仿真卷多 `source_year` 和 `note`。 */
export interface ExamBlueprint {
  rule?: string;
  questions?: number;
  score_total?: number;
  kinds?: { kind: string; questions: number; score: number }[];
  years?: Record<string, number>;
  topics?: Record<string, number>;
  source_year?: number;
  subject?: string;
  note?: string;
}

export interface ExamObservation {
  text: string;
  generated_at: string;
}

export interface Exam {
  id: string;
  title: string;
  subject: string;
  kind: ExamKind;
  status: ExamStatus;
  duration_min: number;
  total_score: number;
  /** 目前已判出的分；主观题还没批改的按 0 算。 */
  score: number | null;
  questions: number;
  paper_ids: string[];
  blueprint: ExamBlueprint;
  started_at: string;
  submitted_at: string | null;
  graded_at: string | null;
  created_at: string;
  /** 倒计时；已交卷是 0，超时未交是负数。交卷时以服务端为准。 */
  remaining_seconds: number;
  late: boolean;
  /** 交卷后生成的行为观察；还没生成时是 null。 */
  observation?: ExamObservation | null;
}

export interface ExamAnswer {
  question_id: string;
  choice: number | number[] | null;
  text: string | null;
  image_path: string | null;
  elapsed_ms: number | null;
  /** 学生自己的作答过程（停留、改动、画板），不是答案。 */
  observation?: QuestionBehavior | null;
}

export interface ExamDetail {
  exam: Exam;
  sections: BankSection[];
  answers: ExamAnswer[];
}

export interface ExamPending {
  question_id: string;
  number: number;
  kind: string;
  score: number;
}

export interface SubmitResult {
  exam: Exam;
  pending: ExamPending[];
  unscored: ExamPending[];
  late: boolean;
}

export interface GradedQuestion {
  question_id: string;
  number: number;
  score: number;
  max_score: number;
  correct: boolean;
  summary: string;
}

export interface GradeNext {
  exam: Exam;
  graded: GradedQuestion | null;
  pending: ExamPending[];
  remaining: number;
}

export interface KindScore {
  kind: string;
  questions: number;
  score: number;
  max: number;
  correct: number;
}

export interface TopicScore {
  topic: string;
  questions: number;
  score: number;
  max: number;
}

export interface TopicCompare {
  topic: string;
  exam_questions: number;
  exam_share: number;
  history_questions: number;
  history_share: number;
  /** 这个考点上丢了多少分（没批改完的主观题按满分算）。 */
  lost: number;
}

export interface TimeItem {
  question_id: string;
  number: number;
  elapsed_ms: number | null;
}

export interface ExamTiming {
  total_ms: number;
  answered: number;
  average_ms: number;
  items: TimeItem[];
}

export interface ExamMistake {
  question_id: string;
  number: number;
  kind: string;
  topic: string;
  stem: string;
  options: string[];
  images: string[];
  choice: number | number[] | null;
  answer: { choices?: number[]; text?: string };
  explanation: string | null;
  solution: string | null;
  score: number;
  max_score: number;
}

export interface ExamResult {
  exam: Exam;
  score: number;
  total_score: number;
  choice_score: number;
  choice_max: number;
  text_score: number;
  text_max: number;
  by_kind: KindScore[];
  by_topic: TopicScore[];
  compare: TopicCompare[];
  timing: ExamTiming;
  mistakes: ExamMistake[];
  pending: ExamPending[];
  unscored: ExamPending[];
  observation?: ExamObservation | null;
  behaviors?: { question_id: string; number: number; behavior: QuestionBehavior }[];
}

export interface SaveAnswerInput {
  question_id: string;
  choice?: number | number[];
  text?: string;
  /** `data:image/png|jpeg` 的 data URI。 */
  image?: string;
  elapsed_ms?: number;
  /** 这次保存时带上这道题的行为快照。 */
  observation?: QuestionBehavior;
}

/** 考场上的一页：一道题（材料在它所属的大题上）。 */
export interface ExamPage {
  section: BankSection;
  question: BankQuestion;
}

const backendRequest = backendFetch(getConfig);

export async function createExam(
  input: { kind: ExamKind; subject: Subject; paper_id?: string },
  request: FetchLike = backendRequest,
): Promise<Exam> {
  return (await call(request, "/bank/exams", "POST", input)).json();
}

export async function fetchExams(
  subject?: Subject,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<Exam[]> {
  const path = subject ? `/bank/exams?subject=${encodeURIComponent(subject)}` : "/bank/exams";
  const body = await getJson<{ exams: Exam[] }>(path, signal, request);
  return body.exams;
}

export function fetchExam(id: string, signal?: AbortSignal, request: FetchLike = backendRequest): Promise<ExamDetail> {
  return getJson(`/bank/exams/${encodeURIComponent(id)}`, signal, request);
}

export async function saveExamAnswer(
  id: string,
  input: SaveAnswerInput,
  request: FetchLike = backendRequest,
): Promise<ExamAnswer> {
  return (await call(request, `/bank/exams/${encodeURIComponent(id)}/answers`, "PUT", input)).json();
}

/** 只记行为、不改作答：给看了但没写的题用。 */
export async function saveExamObservation(
  id: string,
  questionId: string,
  observation: QuestionBehavior,
  request: FetchLike = backendRequest,
): Promise<void> {
  await call(request, `/bank/exams/${encodeURIComponent(id)}/observe`, "PUT", {
    question_id: questionId,
    observation,
  });
}

/** 草稿画板截图：交卷前先存一版，交卷时再交最终一版。 */
export async function saveExamBoard(
  id: string,
  image: string,
  request: FetchLike = backendRequest,
): Promise<{ image_path: string }> {
  return (await call(request, `/bank/exams/${encodeURIComponent(id)}/board`, "POST", { image })).json();
}

export async function submitExam(
  id: string,
  boardImage?: string,
  request: FetchLike = backendRequest,
): Promise<SubmitResult> {
  return (
    await call(
      request,
      `/bank/exams/${encodeURIComponent(id)}/submit`,
      "POST",
      boardImage ? { board_image: boardImage } : undefined,
    )
  ).json();
}

export async function fetchExamObservation(
  id: string,
  regenerate = false,
  request: FetchLike = backendRequest,
): Promise<ExamObservation> {
  return (
    await call(request, `/bank/exams/${encodeURIComponent(id)}/observation`, "POST", { regenerate })
  ).json();
}

export async function gradeNextExamQuestion(
  id: string,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<GradeNext> {
  const response = await call(request, `/bank/exams/${encodeURIComponent(id)}/grade`, "POST", undefined, signal);
  return response.json();
}

export function fetchExamResult(
  id: string,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<ExamResult> {
  return getJson(`/bank/exams/${encodeURIComponent(id)}/result`, signal, request);
}

export async function deleteExam(id: string, request: FetchLike = backendRequest): Promise<void> {
  await call(request, `/bank/exams/${encodeURIComponent(id)}`, "DELETE");
}

/** 导出 Word：后端已经排好版，这里只要把响应存成文件。 */
export async function downloadExamDocx(
  id: string,
  withAnswers: boolean,
  request: FetchLike = backendRequest,
): Promise<void> {
  const response = await ensureOk(
    await request(`/bank/exams/${encodeURIComponent(id)}/export.docx?answers=${withAnswers ? 1 : 0}`),
  );
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `exam-${id}.docx`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface GradeProgress {
  graded: GradedQuestion | null;
  remaining: number;
}

/** 一次批改一题，直到没有待批的主观题；中途失败就停在那里，成绩页可以接着批。 */
export async function gradeExam(
  id: string,
  onProgress?: (progress: GradeProgress) => void,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<Exam> {
  let last = await gradeNextExamQuestion(id, signal, request);
  onProgress?.({ graded: last.graded, remaining: last.remaining });
  // 服务端没有可批的题却还说有剩：别在这里空转。
  if (last.graded === null) return last.exam;
  while (last.remaining > 0) {
    const next = await gradeNextExamQuestion(id, signal, request);
    onProgress?.({ graded: next.graded, remaining: next.remaining });
    if (next.graded === null) return next.exam;
    last = next;
  }
  return last.exam;
}

/** 考场上能选的整卷：同一科目的历年试卷，新的在前。 */
export function paperOptions(papers: { id: string; year: number; title: string }[]): { label: string; value: string }[] {
  return [...papers]
    .sort((a, b) => b.year - a.year)
    .map((paper) => ({ label: `${paper.year} · ${paper.title}`, value: paper.id }));
}

/** 把考试的大题按卷面顺序摊成一道道题：题号定位条按题走，材料跟着它所在的大题。 */
export function examPages(detail: Pick<ExamDetail, "sections">): ExamPage[] {
  const pages: ExamPage[] = [];
  for (const section of detail.sections) {
    for (const question of section.questions) {
      if (!question.retired) pages.push({ section, question });
    }
  }
  return pages.sort((a, b) => a.question.number - b.question.number);
}

export function chosenOf(answer: ExamAnswer | undefined): number[] {
  if (!answer || answer.choice === null) return [];
  return typeof answer.choice === "number" ? [answer.choice] : answer.choice;
}

export function hasAnswer(answer: ExamAnswer | undefined): boolean {
  if (!answer) return false;
  if (typeof answer.choice === "number" || (answer.choice?.length ?? 0) > 0) return true;
  return (answer.text ?? "").trim() !== "" || Boolean(answer.image_path);
}

/** 未作答的题数；交卷确认里提示用。 */
export function unansweredCount(pages: ExamPage[], answers: Record<string, ExamAnswer>): number {
  return pages.filter((page) => !hasAnswer(answers[page.question.id])).length;
}

/** `remaining_seconds` 是负数时说明已经超时，仍可交卷。 */
export function formatRemaining(seconds: number): string {
  const sign = seconds < 0 ? "-" : "";
  const total = Math.abs(Math.trunc(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${sign}${hours}:${pad(minutes)}:${pad(rest)}` : `${sign}${minutes}:${pad(rest)}`;
}

/** 最后五分钟变红。 */
export const TIME_WARNING_SECONDS = 5 * 60;

export function formatSpent(ms: number | null): string {
  if (ms === null || ms < 0) return "未计";
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds === 0 ? `${minutes} 分` : `${minutes} 分 ${seconds} 秒`;
}

export function examStatusLabel(status: ExamStatus): string {
  if (status === "in_progress") return "未交卷";
  if (status === "submitted") return "待批改";
  return "已批改";
}

export function examKindLabel(kind: ExamKind): string {
  return kind === "real" ? "整卷真题" : "仿真卷";
}

/** 作答摘要：选择题给字母，文本题给前 40 字。 */
export function answerLabel(answer: ExamAnswer | undefined): string {
  if (!answer) return "未答";
  const chosen = chosenOf(answer);
  if (chosen.length > 0) return letters(chosen);
  const text = (answer.text ?? "").trim();
  if (text === "" && answer.image_path) return "图片作答";
  return text.length > 40 ? `${text.slice(0, 40)}…` : text || "未答";
}

export function mistakeAnswerLabel(mistake: ExamMistake): string {
  const choices = mistake.answer.choices ?? [];
  if (choices.length > 0) return letters(choices);
  return (mistake.answer.text ?? "").trim() || "见解析";
}

/** 新建考试页上的一句组卷说明。 */
export function blueprintSummary(blueprint: ExamBlueprint, subject: string): string {
  const parts: string[] = [];
  if (blueprint.source_year) parts.push(`按 ${blueprint.source_year} 年卷面结构`);
  const questions = blueprint.questions ?? 0;
  if (questions > 0) parts.push(`${questions} 题`);
  if (blueprint.score_total) parts.push(`${blueprint.score_total} 分`);
  const topics = Object.keys(blueprint.topics ?? {}).length;
  if (topics > 0) parts.push(`${topics} 个考点按近十年频率加权`);
  if (parts.length === 0) return `${subjectLabel(subject)}题库里按真题结构抽题`;
  return `${parts.join("、")}；题目全部取自题库，不编题。`;
}

/** 分项表里的题型名按科目映射（408 的综合题、英语的作文各有名字）。 */
export function kindScoreLabel(subject: string, kind: string): string {
  return kindLabel(subject as Subject, kind);
}
