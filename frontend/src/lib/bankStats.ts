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

/** 考点受控词表里的一项：考点名和它的题数。 */
export interface TopicCount {
  topic: string;
  questions: number;
}

/** 词表的一章；`chapter` 是空串表示这一科没有章节（政治、数学、英语）。 */
export interface ChapterTopics {
  chapter: string;
  topics: TopicCount[];
}

export async function fetchTopics(
  subject: Subject,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<ChapterTopics[]> {
  const body = (await call(
    request,
    `/bank/topics?subject=${subject}`,
    "GET",
    undefined,
    signal,
  )).json() as Promise<{ chapters: ChapterTopics[] }>;
  return (await body).chapters;
}

export interface TopicOption {
  label: string;
  value: string;
}

export interface TopicGroup {
  label: string;
  options: TopicOption[];
}

/** 下拉里最多列这么多考点：408 每章几十个，再多就翻不动了。 */
export const TOPIC_LIMIT = 30;

/** 408 的综合题没有章，分组时也就没有章名可写。 */
export const UNCHAPTERED_LABEL = "未分章";

/** 408 有章，按章分组；其它科只有一章、章名是空的，直接平铺。 */
export function topicGroups(chapters: ChapterTopics[]): (TopicOption | TopicGroup)[] {
  const option = (item: TopicCount): TopicOption => ({
    label: `${item.topic}（${item.questions} 题）`,
    value: item.topic,
  });
  const some = (chapter: ChapterTopics) => chapter.topics.slice(0, TOPIC_LIMIT).map(option);
  if (!chapters.some((chapter) => chapter.chapter !== "")) {
    return chapters.flatMap(some);
  }
  return chapters.map((chapter) => ({
    label: chapter.chapter || UNCHAPTERED_LABEL,
    options: some(chapter),
  }));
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
