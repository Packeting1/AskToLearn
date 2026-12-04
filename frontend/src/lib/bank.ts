import { type FetchLike, backendFetch, getConfig } from "./backend";
import { cachedRead } from "./bankCache";
import { call, getJson } from "./http";

export type Subject = "politics" | "math2" | "english2" | "cs408";

export const SUBJECTS: { id: Subject; label: string }[] = [
  { id: "politics", label: "政治" },
  { id: "math2", label: "数学二" },
  { id: "english2", label: "英语二" },
  { id: "cs408", label: "408" },
];

/** 题型取值和后端 `bank/models.py` 一致。 */
export const KINDS: Record<Subject, { id: string; label: string }[]> = {
  politics: [
    { id: "single", label: "单选" },
    { id: "multiple", label: "多选" },
    { id: "analysis", label: "分析" },
  ],
  math2: [
    { id: "choice", label: "选择" },
    { id: "fill", label: "填空" },
    { id: "solution", label: "解答" },
  ],
  english2: [
    { id: "cloze", label: "完形" },
    { id: "reading", label: "阅读" },
    { id: "part_b", label: "Part B" },
    { id: "translation", label: "翻译" },
    { id: "writing_a", label: "小作文" },
    { id: "writing_b", label: "大作文" },
  ],
  cs408: [
    { id: "single", label: "单选" },
    { id: "comprehensive", label: "综合" },
  ],
};

const CHOICE_KINDS = new Set(["single", "multiple", "choice", "cloze", "reading", "part_b"]);
/** 一份材料配多道小题的大题：作答时整组一起显示、一起提交。 */
const GROUPED_KINDS = new Set(["cloze", "reading", "part_b"]);

export const isChoice = (kind: string) => CHOICE_KINDS.has(kind);
export const isGrouped = (kind: string) => GROUPED_KINDS.has(kind);
export const isMultiple = (kind: string) => kind === "multiple";

export type Verify = "ok" | "manual" | "single_source" | "missing_answer";

export interface BankQuestion {
  id: string;
  paper_id: string;
  section_id: string;
  subject: Subject;
  year: number;
  number: number;
  kind: string;
  score: number | null;
  stem: string;
  options: string[];
  images: string[];
  tags: string[];
  topic: string;
  verify: Verify;
  retired: boolean;
}

export interface BankSection {
  id: string;
  idx: number;
  title: string;
  kind: string;
  score: number | null;
  material: string | null;
  instructions: string | null;
  questions: BankQuestion[];
}

export interface BankPaper {
  id: string;
  subject: Subject;
  year: number;
  title: string;
  score_total: number | null;
  duration_min: number | null;
  questions: number;
}

export interface PaperDetail {
  paper: BankPaper;
  sections: BankSection[];
}

export interface Attempt {
  correct: boolean | null;
  answer: { choices?: number[]; text?: string };
  explanation: string | null;
  solution: string | null;
  concept: string;
}

/** 一页要显示的内容：一份材料加它的小题，或单独一道题。 */
export interface Page {
  section: BankSection;
  questions: BankQuestion[];
}

const backendRequest = backendFetch(getConfig);

export const subjectLabel = (subject: string) =>
  SUBJECTS.find((item) => item.id === subject)?.label ?? subject;

export function kindLabel(subject: Subject, kind: string): string {
  return KINDS[subject].find((item) => item.id === kind)?.label ?? kind;
}

/**
 * 建议用时：题库没有难度字段，按题型和分值给一个保守估计，只用来提醒别在一道题上耗太久。
 * 不把它说成“标准用时”，学生可以自己判断。
 */
export function suggestedMinutes(question: Pick<BankQuestion, "kind" | "score">): number {
  const score = question.score ?? 0;
  switch (question.kind) {
    case "writing_a":
      return 20;
    case "writing_b":
      return 35;
    case "translation":
      return 20;
    case "analysis":
    case "solution":
    case "comprehensive":
      return Math.max(8, Math.round(score * 1.2));
    case "cloze":
      return 12;
    case "reading":
    case "part_b":
      return 10;
    case "multiple":
      return 3;
    case "fill":
      return 4;
    default:
      return score >= 5 ? 4 : 2;
  }
}

export function questionTitle(question: Pick<BankQuestion, "year" | "subject" | "number">): string {
  return `${question.year} ${subjectLabel(question.subject)} 第 ${question.number} 题`;
}

export function verifyLabel(verify: Verify): string {
  if (verify === "single_source") return "单一来源";
  if (verify === "missing_answer") return "待校对";
  return "参考答案";
}

export const letters = (indices: number[]) => indices.map((index) => String.fromCharCode(65 + index)).join("");

/** 完形和 Part B 的材料用 `{{n}}` 标空位。 */
export function markBlanks(material: string): string {
  return material.replace(/\{\{(\d+)\}\}/g, "**【$1】**");
}

/** 完形、Part B 的小题只有导入时补的占位题干，作答区里直接写「第 n 空」。 */
export function blankLabel(question: Pick<BankQuestion, "kind" | "number">): string {
  return question.kind === "cloze" ? `第 ${question.number} 空` : `第 ${question.number} 题`;
}

/** 配图的 Markdown 地址是 `/bank/assets/…`，要带令牌才取得到，所以渲染前要换成 blob 地址。 */
export const ASSET_PATTERN = /\/bank\/assets\/([^\s)"'<>]+)/g;

export function assetPathsIn(text: string): string[] {
  return [...new Set([...text.matchAll(ASSET_PATTERN)].map((match) => match[1]))];
}

/** 题干里没有内嵌的配图（`images` 里的相对路径）。 */
export function extraImages(question: Pick<BankQuestion, "stem" | "images">): string[] {
  const inline = new Set(assetPathsIn(question.stem));
  return question.images.filter((path) => !inline.has(path));
}

/** 这一页题干、选项、材料和附加图里出现的全部题库图片；去重后给「问问 AI」带着上传。 */
export function pageImagePaths(page: Page): string[] {
  const paths = new Set<string>();
  const texts = [
    page.section.material ?? "",
    ...page.questions.flatMap((question) => [question.stem, ...question.options]),
  ];
  for (const text of texts) {
    for (const path of assetPathsIn(text)) paths.add(path);
  }
  for (const question of page.questions) {
    for (const path of extraImages(question)) paths.add(path);
  }
  return [...paths];
}

export interface QuestionQuery {
  subject?: Subject;
  year?: number;
  kind?: string;
  topic?: string;
  q?: string;
  /** 只看收藏过 / 标了不确定的题。 */
  mark?: MarkKind;
  limit?: number;
  offset?: number;
}

function queryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

/**
 * 下面几个只读接口会走 `bankCache`：题库导入后是静态的，同一科目短时间内重复拉没有意义。
 * 传了自定义 `request` 就不进缓存（测试、特殊客户端用），行为和以前一样。
 */
export function fetchPapers(subject?: Subject, signal?: AbortSignal, request?: FetchLike): Promise<BankPaper[]> {
  const path = `/bank/papers${queryString({ subject })}`;
  if (request) return getJson<{ papers: BankPaper[] }>(path, signal, request).then((body) => body.papers);
  return cachedRead(
    `papers:${subject ?? "*"}`,
    () => getJson<{ papers: BankPaper[] }>(path).then((body) => body.papers),
    signal,
  );
}

export function fetchPaper(id: string, signal?: AbortSignal, request?: FetchLike): Promise<PaperDetail> {
  const path = `/bank/papers/${encodeURIComponent(id)}`;
  if (request) return getJson(path, signal, request);
  return cachedRead(`paper:${id}`, () => getJson<PaperDetail>(path), signal);
}

export function fetchQuestions(
  query: QuestionQuery,
  signal?: AbortSignal,
  request?: FetchLike,
): Promise<{ questions: BankQuestion[]; total: number }> {
  return getJson(`/bank/questions${queryString({ ...query })}`, signal, request);
}

export function fetchQuestion(
  id: string,
  signal?: AbortSignal,
  request?: FetchLike,
): Promise<{ question: BankQuestion; section: BankSection }> {
  const path = `/bank/questions/${encodeURIComponent(id)}`;
  if (request) return getJson(path, signal, request);
  return cachedRead(`question:${id}`, () => getJson<{ question: BankQuestion; section: BankSection }>(path), signal);
}

export interface AttemptInput {
  question_id: string;
  attempt_id: string;
  choice?: number | number[];
  text?: string;
  elapsed_ms?: number;
}

export async function submitAttempt(input: AttemptInput, request: FetchLike = backendRequest): Promise<Attempt> {
  return (await call(request, "/bank/attempts", "POST", { ...input, mode: "practice" })).json();
}

/** 一道题是怎么被搜到的：关键词、按意思，或两者都中了。 */
export type Matched = "keyword" | "semantic" | "both";

export interface SearchHit {
  question: BankQuestion;
  /** RRF 合并分，只用来排序。 */
  score: number;
  matched: Matched;
}

export interface SearchResult {
  results: SearchHit[];
  total: number;
  /** 这一次有没有用上语义；没有嵌入服务时是 false。 */
  semantic: boolean;
}

export const matchedLabel = (matched: Matched) =>
  matched === "both" ? "关键词 + 语义" : matched === "semantic" ? "语义" : "关键词";

export function searchBank(
  query: { q: string; subject?: Subject; limit?: number },
  signal?: AbortSignal,
  request?: FetchLike,
): Promise<SearchResult> {
  return getJson(`/bank/search${queryString({ ...query })}`, signal, request);
}

/** 取一道题所在的整页：成组的大题要整份试卷里的小题，其余只要这一道和它的材料。 */
export async function loadPage(question: BankQuestion, signal?: AbortSignal, request?: FetchLike): Promise<Page> {
  if (isGrouped(question.kind)) {
    const detail = await fetchPaper(question.paper_id, signal, request);
    const section = detail.sections.find((item) => item.id === question.section_id);
    if (section) return { section, questions: section.questions.filter((item) => !item.retired) };
  }
  const { section } = await fetchQuestion(question.id, signal, request);
  return { section, questions: [question] };
}

/** 一份试卷拆成页：成组的大题一页，其余每题一页；作废的题不出现。 */
export function pagesOf(detail: PaperDetail): Page[] {
  return detail.sections.flatMap((section) => {
    const questions = section.questions.filter((question) => !question.retired);
    if (questions.length === 0) return [];
    if (isGrouped(section.kind)) return [{ section, questions }];
    return questions.map((question) => ({ section, questions: [question] }));
  });
}

/** 随机抽一道符合条件的题；题库里没有时返回 undefined。 */
export async function drawQuestion(
  query: QuestionQuery,
  signal?: AbortSignal,
  request: FetchLike = backendRequest,
): Promise<BankQuestion | undefined> {
  const first = await fetchQuestions({ ...query, limit: 1, offset: 0 }, signal, request);
  if (first.total === 0) return undefined;
  const offset = Math.floor(Math.random() * first.total);
  if (offset === 0) return first.questions[0];
  const page = await fetchQuestions({ ...query, limit: 1, offset }, signal, request);
  return page.questions[0] ?? first.questions[0];
}

export type MarkKind = "star" | "unsure";

export const MARK_LABELS: Record<MarkKind, string> = { star: "收藏", unsure: "不确定" };

export interface QuestionMark {
  question_id: string;
  kind: MarkKind;
  note: string | null;
}

/** 标记会随时改，所以不进 `bankCache`：读的就是当前状态。 */
export function fetchMarks(
  query: { kind?: MarkKind; subject?: Subject } = {},
  signal?: AbortSignal,
  request?: FetchLike,
): Promise<QuestionMark[]> {
  return getJson<{ marks?: QuestionMark[] }>(`/bank/marks${queryString({ ...query })}`, signal, request).then(
    (body) => body.marks ?? [],
  );
}

/** 一题一个标记；`kind` 为 null 就是清掉。 */
export async function setMark(
  questionId: string,
  kind: MarkKind | null,
  request: FetchLike = backendRequest,
): Promise<void> {
  await call(request, `/bank/marks/${encodeURIComponent(questionId)}`, "PUT", { kind });
}

/** 题号上的小标记一次只显示一种：不确定 > 收藏 > 做过。 */
export function pageMark(done: boolean, kinds: (MarkKind | undefined)[]): string | undefined {
  if (kinds.includes("unsure")) return "is-unsure";
  if (kinds.includes("star")) return "is-starred";
  return done ? "is-done" : undefined;
}

export interface Recommendation {
  questions: BankQuestion[];
  /** 对上了的薄弱 / 到期考点；`fallback` 为真时它是空的，题是随机挑的。 */
  topics: string[];
  fallback: boolean;
}

export function recommendQuestions(
  query: { subject?: Subject; limit?: number; exclude?: string[] },
  signal?: AbortSignal,
  request?: FetchLike,
): Promise<Recommendation> {
  const search = new URLSearchParams();
  if (query.subject) search.set("subject", query.subject);
  if (query.limit) search.set("limit", String(query.limit));
  for (const id of query.exclude ?? []) search.append("exclude", id);
  const text = search.toString();
  return getJson<Recommendation>(`/bank/recommend${text ? `?${text}` : ""}`, signal, request);
}
/** 每次作答一个 id：服务端靠它幂等记账，同一次作答重试要沿用同一个。 */
export function newAttemptId(): string {
  return crypto.randomUUID();
}

/** 一道题（或一大题的一组小题）的题干、选项、我的作答和参考答案，Markdown。 */
export function questionNote(
  page: Page,
  picked: Record<string, number[]>,
  results: Record<string, Attempt>,
): string {
  const first = page.questions[0];
  const single = page.questions.length === 1;
  const blocks = [
    single
      ? `**${questionTitle(first)}**`
      : `**${first.year} ${subjectLabel(first.subject)} · ${page.section.title}**`,
  ];
  if (page.section.material) blocks.push(page.section.material);
  if (single) {
    const body = [first.stem];
    if (first.options.length > 0) {
      body.push(first.options.map((option, index) => `${letters([index])}. ${option}`).join("\n"));
    }
    blocks.push(body.filter(Boolean).join("\n\n"));
  }
  const mine = single ? (picked[first.id] ?? []) : [];
  const answer = single ? (results[first.id]?.answer.choices ?? []) : [];
  if (single) {
    const lines = [mine.length > 0 ? `我的作答：${letters(mine)}` : "我还没有作答"];
    if (answer.length > 0) lines.push(`参考答案：${letters(answer)}`);
    blocks.push(lines.join("\n"));
  } else {
    blocks.push(
      page.questions
        .map((question) => {
          const chosen = picked[question.id] ?? [];
          const right = results[question.id]?.answer.choices ?? [];
          const parts = [`第 ${question.number} 题：${chosen.length > 0 ? `我选 ${letters(chosen)}` : "未答"}`];
          if (right.length > 0) parts.push(`参考答案 ${letters(right)}`);
          return parts.join("，");
        })
        .join("\n"),
    );
  }
  return blocks.join("\n\n");
}

export function askText(page: Page, picked: Record<string, number[]>, results: Record<string, Attempt>): string {
  const first = page.questions[0];
  const what =
    page.questions.length === 1
      ? `这道真题（${questionTitle(first)}）`
      : `这组真题（${first.year} ${subjectLabel(first.subject)}，${page.section.title}）`;
  return `帮我讲一讲${what}。\n\n${questionNote(page, picked, results)}\n\n请说明每道题为什么这么选。`;
}
