import { type BankQuestion, letters, questionTitle } from "./bank";
import { type FetchLike, backendFetch, getConfig } from "./backend";
import { call } from "./learning";

export type Verdict = "hit" | "partial" | "miss";
export type GradeErrorType = "concept" | "method" | "calculation" | "reading";

export interface GradeStep {
  title: string;
  /** 服务端按命中程度换算后的得分。 */
  score: number;
  max: number;
  verdict: Verdict;
  comment: string;
}

/** 坐标是相对学生答案图片的 0–1 归一化框。 */
export interface GradeComment {
  text: string;
  x?: number | null;
  y?: number | null;
  w?: number | null;
  h?: number | null;
}

export interface GradeError {
  type: GradeErrorType;
  evidence: string;
}

export interface RubricStep {
  title: string;
  max: number;
  criteria: string;
}

export interface Rubric {
  steps: RubricStep[];
  total: number;
  notes?: string;
}

export interface GradeResult {
  attempt_id: string;
  question_id: string;
  score: number;
  max_score: number;
  correct: boolean;
  evidence: "direct" | "after_explanation";
  concept: string;
  steps: GradeStep[];
  comments: GradeComment[];
  errors: GradeError[];
  summary: string;
  rubric: Rubric;
  answer: { choices?: number[]; text?: string };
  explanation: string | null;
  solution: string | null;
  image_path: string | null;
}

export interface GradeInput {
  question_id: string;
  attempt_id: string;
  text?: string;
  image?: string;
  elapsed_ms?: number;
  /** 学生先看了参考答案再提交的：只存档，不计入掌握度。 */
  viewed_answer: boolean;
}

const backendRequest = backendFetch(getConfig);

export async function gradeAnswer(
  input: GradeInput,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<GradeResult> {
  return (await call(request, "/bank/grade", "POST", { ...input, mode: "practice" }, signal)).json();
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  hit: "命中",
  partial: "部分命中",
  miss: "未命中",
};

export const GRADE_ERROR_LABEL: Record<GradeErrorType, string> = {
  concept: "概念",
  method: "方法",
  calculation: "计算",
  reading: "审题",
};

export interface AnnotationBox {
  left: number;
  top: number;
  width: number;
  height: number;
  text: string;
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** 只有四个坐标齐全的批注才画框；缺坐标的批注在下面按条列出来。 */
export function annotationBoxes(comments: GradeComment[]): AnnotationBox[] {
  return comments.flatMap((comment) => {
    const { x, y, w, h } = comment;
    if (x == null || y == null || w == null || h == null) return [];
    const left = clamp(x);
    const top = clamp(y);
    return [
      {
        left,
        top,
        width: Math.min(clamp(w), 1 - left),
        height: Math.min(clamp(h), 1 - top),
        text: comment.text,
      },
    ];
  });
}

export function plainComments(comments: GradeComment[]): GradeComment[] {
  return comments.filter((comment) => annotationBoxes([comment]).length === 0);
}

/** 参考答案：选择题给字母，主观题给文字。 */
export function referenceText(result: Pick<GradeResult, "answer">): string {
  const choices = result.answer.choices ?? [];
  if (choices.length > 0) return letters(choices);
  return (result.answer.text ?? "").trim();
}

/** 得分率；成绩和步骤表都用它。 */
export function scorePercent(score: number, max: number): number {
  return max <= 0 ? 0 : Math.round((score / max) * 100);
}

/** 「问问 AI」：题干、我的答案和批改结果一起带给模型。 */
export function gradeDiscussionPrompt(question: BankQuestion, text: string, result: GradeResult): string {
  const steps = result.steps
    .map((step) => `- ${step.title}（${step.score}/${step.max}，${VERDICT_LABEL[step.verdict]}）${step.comment}`)
    .join("\n");
  const errors = result.errors
    .map((error) => `- ${GRADE_ERROR_LABEL[error.type]}：${error.evidence}`)
    .join("\n");
  return [
    `帮我看看这道题的作答（${questionTitle(question)}）。`,
    "**题干**",
    question.stem,
    "**我的作答**",
    text.trim() || "（只交了图片）",
    result.concept ? `**考点**：${result.concept}` : "",
    `**批改结果**：${result.score} / ${result.max_score} 分`,
    steps,
    errors ? `**错因**\n${errors}` : "",
    `**批改总结**：${result.summary}`,
    "请说明怎么补上没拿到的采分点，并给出满分的答法思路。",
  ]
    .filter(Boolean)
    .join("\n\n");
}
