import { type FetchLike, backendFetch, getConfig } from "./backend";
import { type BankQuestion, type Subject, fetchQuestions } from "./bank";
import { call } from "./learning";

export interface StatGroup {
  key: string;
  questions: number;
  score: number;
  choice: number;
  text: number;
}

export interface BankStats {
  subject: Subject | null;
  by: string;
  total: StatGroup;
  groups: StatGroup[];
  answers: { answer: string; questions: number }[];
  coverage: { subject: string; years: number[]; questions: number }[];
  /** 样本口径；旧版后端没有，由 `sampleOf` 用覆盖年份和总题数补。 */
  sample?: { papers: number; questions: number };
}

const backendRequest = backendFetch(getConfig);

export async function fetchStats(
  subject: Subject,
  by: "year" | "kind" | "tag" | "answer",
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<BankStats> {
  return (await call(request, `/bank/stats?subject=${subject}&by=${by}`, "GET", undefined, signal)).json();
}

export interface Sample {
  papers: number;
  questions: number;
  from?: number;
  to?: number;
}

export function sampleOf(stats: BankStats, subject: Subject): Sample {
  const years = stats.coverage.find((item) => item.subject === subject)?.years ?? [];
  return {
    papers: stats.sample?.papers ?? years.length,
    questions: stats.sample?.questions ?? stats.total.questions,
    from: years.length > 0 ? Math.min(...years) : undefined,
    to: years.length > 0 ? Math.max(...years) : undefined,
  };
}

/** 套数太少时，分布只能当描述，不能当规律。 */
export const MIN_PAPERS = 2;

export function sampleLabel(sample: Sample): string {
  const range = sample.from === undefined ? "" : sample.from === sample.to ? `${sample.from}，` : `${sample.from}–${sample.to}，`;
  return `${range}${sample.papers} 套卷、${sample.questions} 题`;
}

export interface HeatRow {
  topic: string;
  total: number;
  byYear: Record<number, number>;
}

/** 单次最多取这么多题数年份；比它多的考点（科目、章节这类大标签）不进热力图。 */
const HEAT_PAGE = 200;
export const HEAT_ROWS = 20;

/** 考点 × 年份：对高频考点各取一页题目按年份计数，接口没有按考点分年的统计。 */
export async function fetchHeatmap(
  subject: Subject,
  topics: StatGroup[],
  signal?: AbortSignal,
  request?: FetchLike,
): Promise<HeatRow[]> {
  const candidates = topics.filter((group) => group.questions <= HEAT_PAGE).slice(0, HEAT_ROWS);
  const rows = await Promise.all(
    candidates.map(async (group) => {
      const { questions } = await fetchQuestions({ subject, topic: group.key, limit: HEAT_PAGE }, signal, request);
      return { topic: group.key, total: questions.length, byYear: countByYear(questions) };
    }),
  );
  return rows.filter((row) => row.total > 0);
}

function countByYear(questions: BankQuestion[]): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const question of questions) counts[question.year] = (counts[question.year] ?? 0) + 1;
  return counts;
}
