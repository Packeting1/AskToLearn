import type { FetchLike } from "./backend";
import { type BankQuestion, type Subject, fetchQuestions } from "./bank";
import { cachedRead } from "./bankCache";
import { getJson } from "./http";
import {
  type RangeSelection,
  type YearRange,
  inRange,
  isWholeRange,
  rangeKey,
  rangeQuery,
  resolveRange,
} from "./statsRange";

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

/**
 * 统计、词表和热力图也走 `bankCache`：同一科目的分布短时间内不会变，
 * 切回「规律」页签不用重新算一遍。传了自定义 `request` 就不进缓存。
 */
export function fetchStats(
  subject: Subject,
  by: "year" | "kind" | "tag" | "answer",
  signal?: AbortSignal,
  request?: FetchLike,
  range: YearRange = {},
): Promise<BankStats> {
  const path = `/bank/stats?subject=${subject}&by=${by}${rangeQuery(range)}`;
  if (request) return getJson<BankStats>(path, signal, request);
  return cachedRead(`stats:${subject}:${by}:${rangeKey(range)}`, () => getJson<BankStats>(path), signal);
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

export function fetchTopics(
  subject: Subject,
  signal?: AbortSignal,
  request?: FetchLike,
): Promise<ChapterTopics[]> {
  const path = `/bank/topics?subject=${subject}`;
  const load = (inner?: AbortSignal) =>
    getJson<{ chapters: ChapterTopics[] }>(path, inner, request).then((body) => body.chapters);
  if (request) return load(signal);
  return cachedRead(`topics:${subject}`, () => load(), signal);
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

/** 这一科有卷的全部年份（不受 since / until 影响）。 */
export function coverageYears(stats: BankStats, subject: Subject): number[] {
  return stats.coverage.find((item) => item.subject === subject)?.years ?? [];
}

/** `covered` 是这次统计实际覆盖的年份（限定范围时比 coverage 少）；不传就用 coverage。 */
export function sampleOf(stats: BankStats, subject: Subject, covered?: number[]): Sample {
  const years = covered && covered.length > 0 ? covered : coverageYears(stats, subject);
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

/**
 * 考点 × 年份：对高频考点各取一页题目按年份计数，接口没有按考点分年的统计。
 * 一次要发二十来个请求，所以每个考点的分年计数单独缓存（`heat:<科目>:<考点>`），
 * 换年份范围只在列上裁剪，已经算过的考点不会再发请求。
 * `topics` 是限定范围后的考点统计：行的取舍和排序跟着范围走。
 */
export function fetchHeatmap(
  subject: Subject,
  topics: StatGroup[],
  signal?: AbortSignal,
  request?: FetchLike,
  range: YearRange = {},
): Promise<HeatRow[]> {
  const candidates = topics.filter((group) => group.questions <= HEAT_PAGE).slice(0, HEAT_ROWS);
  const byYear = (topic: string) => {
    const load = async (inner?: AbortSignal) => {
      const { questions } = await fetchQuestions({ subject, topic, limit: HEAT_PAGE }, inner, request);
      return countByYear(questions);
    };
    return request ? load(signal) : cachedRead(`heat:${subject}:${topic}`, () => load(), signal);
  };
  return Promise.all(
    candidates.map(async (group) => {
      const counts = clip(await byYear(group.key), range);
      return { topic: group.key, total: sum(counts), byYear: counts };
    }),
  ).then((rows) => rows.filter((row) => row.total > 0));
}

function clip(counts: Record<number, number>, range: YearRange): Record<number, number> {
  return Object.fromEntries(Object.entries(counts).filter(([year]) => inRange(Number(year), range)));
}

const sum = (counts: Record<number, number>) => Object.values(counts).reduce((total, count) => total + count, 0);

function countByYear(questions: BankQuestion[]): Record<number, number> {
  const counts: Record<number, number> = {};
  for (const question of questions) counts[question.year] = (counts[question.year] ?? 0) + 1;
  return counts;
}

export interface StatsBundle {
  year: BankStats;
  kind: BankStats;
  tag: BankStats;
  answer: BankStats;
  heat: HeatRow[];
  /** 这一科有卷的全部年份，选年份的面板据此列出选项。 */
  years: number[];
  /** 这次统计实际落到的范围（选「全部」或范围覆盖全部年份时是空）。 */
  range: YearRange;
}

/**
 * 规律页要的全部数据。「全部年份」四个请求并行；限定了范围就先要一份不限范围的年份统计
 * （为了知道这一科有哪些年、也是缓存里现成的），再按范围取其余几份。
 */
export async function loadStatsBundle(
  subject: Subject,
  selection: RangeSelection,
  signal?: AbortSignal,
): Promise<StatsBundle> {
  const unbounded = selection.mode === "all";
  const base = await fetchStats(subject, "year", signal);
  const years = coverageYears(base, subject);
  const range = resolveRange(selection, years);
  const bounded = unbounded || isWholeRange(range);
  const [year, kind, tag, answer] = await Promise.all([
    bounded ? base : fetchStats(subject, "year", signal, undefined, range),
    fetchStats(subject, "kind", signal, undefined, range),
    fetchStats(subject, "tag", signal, undefined, range),
    fetchStats(subject, "answer", signal, undefined, range),
  ]);
  const heat = await fetchHeatmap(subject, tag.groups, signal, undefined, range);
  return { year, kind, tag, answer, heat, years, range };
}
