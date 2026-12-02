import { ThunderboltOutlined } from "@ant-design/icons";
import { Alert, Button, Drawer, Empty, Input, Segmented, Select, Spin, Tabs, Tag } from "antd";
import { useEffect, useRef, useState } from "react";
import "../styles/bank.css";
import "../styles/bank-exam.css";

import {
  type Attempt,
  type BankPaper,
  type BankQuestion,
  type Matched,
  type Page,
  type PaperDetail,
  type Subject,
  KINDS,
  SUBJECTS,
  drawQuestion,
  fetchPaper,
  fetchPapers,
  fetchQuestion,
  fetchQuestions,
  loadPage,
  matchedLabel,
  newAttemptId,
  pagesOf,
  questionTitle,
  searchBank,
  subjectLabel,
  submitAttempt,
} from "../lib/bank";
import { type ChapterTopics, fetchTopics, topicGroups } from "../lib/bankStats";
import { BankExamPanel } from "./BankExamPanel";
import { QuestionPage, type SubmitInput } from "./BankQuestion";
import { BankStatsView } from "./BankStatsView";

type Tab = "practice" | "papers" | "exam" | "stats";

interface BankPanelProps {
  open: boolean;
  onClose: () => void;
  /** 新开对话，把题目、作答和答案预填进输入框。 */
  onAsk: (text: string) => void;
  /** 收藏到笔记本（没开学习存储时不传）。 */
  onBookmark?: (text: string) => void;
  /** 错题本里「再批一次」要直接打开某道题的批改。 */
  target?: { questionId: string; text: string };
  onTargetUsed?: () => void;
  /** 当前模型能不能看图（决定批改能不能收答案图片）。 */
  vision?: boolean;
  /** 后端配了嵌入服务：搜索走混合检索，否则只按关键词。 */
  embedding?: boolean;
}

const SEARCH_LIMIT = 20;
/** 边打字边搜：停手这么久才发请求。 */
const SEARCH_DEBOUNCE = 300;

interface Found {
  /** 这一批结果对应哪次输入，输入变了就先不显示，免得闪一下上次的结果。 */
  query: string;
  hits: { question: BankQuestion; matched: Matched }[];
  semantic: boolean;
  total: number;
  error?: string;
}

/** 结果列表里的题干：去掉题图和公式定界符，太长截断。 */
function preview(stem: string): string {
  const text = stem
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\${1,2}/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

/** 侧栏「真题」：练习（随机真题）、试卷（按年份整卷）、模拟考、规律（统计）。 */
export function BankPanel({
  open,
  onClose,
  onAsk,
  onBookmark,
  target,
  onTargetUsed,
  vision = true,
  embedding = false,
}: BankPanelProps) {
  const [tab, setTab] = useState<Tab>("practice");
  const [subject, setSubject] = useState<Subject>("politics");
  const [year, setYear] = useState<number>();
  const [kind, setKind] = useState<string>();
  const [topic, setTopic] = useState<string>();
  const [papers, setPapers] = useState<BankPaper[]>();
  const [topics, setTopics] = useState<ChapterTopics[]>();
  const [failed, setFailed] = useState(false);
  const [results, setResults] = useState<Record<string, Attempt>>({});
  /** 练习页签：抽过的题按顺序留着，左右方向键能往回翻。 */
  const [walk, setWalk] = useState<{ pages: Page[]; at: number }>({ pages: [], at: -1 });
  /** 从错题本跳进来时要预填的作答。 */
  const [seed, setSeed] = useState<{ questionId: string; text: string }>();
  const [drawing, setDrawing] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [allPapers, setAllPapers] = useState<BankPaper[]>();
  const [paper, setPaper] = useState<{ detail: PaperDetail; at: number }>();
  const [paperBusy, setPaperBusy] = useState(false);
  /** 搜索框里的字；清空就回到随机抽题。 */
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>();
  const drawRequest = useRef<AbortController>(undefined);

  // 换科目要连筛选一起清掉，否则会拿上一科的题型、考点去查新科目。
  function changeSubject(value: Subject) {
    setSubject(value);
    setYear(undefined);
    setKind(undefined);
    setTopic(undefined);
    setWalk({ pages: [], at: -1 });
    setNotice(undefined);
    setFound(undefined);
    setQuery("");
    setFailed(false);
  }

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void Promise.all([
      fetchPapers(subject, controller.signal),
      fetchTopics(subject, controller.signal),
    ]).then(
      ([list, chapters]) => {
        if (controller.signal.aborted) return;
        setPapers(list);
        setTopics(chapters);
        setFailed(false);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [open, subject]);

  useEffect(() => {
    if (!open || tab !== "papers") return;
    const controller = new AbortController();
    void fetchPapers(undefined, controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) setAllPapers(list);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [open, tab]);

  useEffect(() => {
    if (!open || !target) return;
    const controller = new AbortController();
    let live = true;
    fetchQuestion(target.questionId, controller.signal).then(
      async ({ question }) => {
        const loaded = await loadPage(question, controller.signal);
        if (!live) return;
        setTab("practice");
        setWalk({ pages: [loaded], at: 0 });
        setSeed(target);
        onTargetUsed?.();
      },
      () => {
        if (!live) return;
        setNotice("找不到这道题，可能题库换过了。");
        onTargetUsed?.();
      },
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [open, target, onTargetUsed]);

  useEffect(() => {
    const text = query.trim();
    if (!open || tab !== "practice" || !text) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const request = embedding
        ? searchBank({ q: text, subject, limit: SEARCH_LIMIT }, controller.signal).then((body) => ({
            query: text,
            hits: body.results.map((hit) => ({ question: hit.question, matched: hit.matched })),
            semantic: body.semantic,
            total: body.total,
          }))
        : fetchQuestions({ q: text, subject, limit: SEARCH_LIMIT }, controller.signal).then((body) => ({
            query: text,
            hits: body.questions.map((question) => ({ question, matched: "keyword" as const })),
            semantic: false,
            total: body.total,
          }));
      request.then(
        (result) => {
          if (!controller.signal.aborted) setFound(result);
        },
        () => {
          if (controller.signal.aborted) return;
          setFound({
            query: text,
            hits: [],
            semantic: false,
            total: 0,
            error: "搜索失败，确认后端已导入题库。",
          });
        },
      );
    }, SEARCH_DEBOUNCE);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, tab, query, subject, embedding]);

  // 输入变了就先把上一批结果藏起来：它对应的是旧输入。
  const shown = found && found.query === query.trim() ? found : undefined;

  const page = walk.pages[walk.at];
  const paperPages = paper ? pagesOf(paper.detail) : [];
  const paperPage = paper && paperPages.length > 0 ? paperPages[paper.at] : undefined;

  async function attempt(question: BankQuestion, input: SubmitInput) {
    const result = await submitAttempt({
      question_id: question.id,
      attempt_id: newAttemptId(),
      ...input,
    });
    setResults((current) => ({ ...current, [question.id]: result }));
  }

  /** 批改里的「再试一次」：清掉参考答案，让这道题回到可作答状态。 */
  function reset(question: BankQuestion) {
    setResults((current) => {
      const next = { ...current };
      delete next[question.id];
      return next;
    });
    setSeed(undefined);
  }

  async function draw() {
    drawRequest.current?.abort();
    const controller = new AbortController();
    drawRequest.current = controller;
    setDrawing(true);
    setNotice(undefined);
    try {
      const question = await drawQuestion({ subject, year, kind, topic }, controller.signal);
      if (controller.signal.aborted) return;
      if (!question) {
        setNotice("这个筛选下没有题目，换一个条件试试。");
        return;
      }
      const loaded = await loadPage(question, controller.signal);
      if (controller.signal.aborted) return;
      setWalk((current) => ({ pages: [...current.pages, loaded], at: current.pages.length }));
    } catch (failure) {
      if (!controller.signal.aborted) {
        setNotice(failure instanceof Error ? failure.message : "取题失败，检查后端是否已导入题库。");
      }
    } finally {
      if (!controller.signal.aborted) setDrawing(false);
    }
  }

  async function openPaper(id: string) {
    setPaperBusy(true);
    setNotice(undefined);
    try {
      setPaper({ detail: await fetchPaper(id), at: 0 });
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : "试卷打不开，检查后端是否已导入题库。");
    } finally {
      setPaperBusy(false);
    }
  }

  function drawNext() {
    void draw();
  }

  /** 点一条搜索结果：接在抽过的题后面，方向键照样能往回翻。 */
  async function openFound(question: BankQuestion) {
    try {
      const loaded = await loadPage(question);
      setWalk((current) => ({ pages: [...current.pages, loaded], at: current.pages.length }));
    } catch {
      setNotice("这道题打不开，可能题库换过了。");
    }
  }

  const practice = (
    <div className="bank-pane">
      <Segmented
        block
        value={subject}
        onChange={(value) => changeSubject(value as Subject)}
        options={SUBJECTS.map((item) => ({ label: item.label, value: item.id }))}
      />
      <Input
        allowClear
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={embedding ? "描述题意找题，如「先换元再求极限」" : "搜题干里的关键词"}
        aria-label="搜索真题"
        prefix={<span className="bank-search-icon">🔍</span>}
      />
      <div className="bank-filter-row">
        <Select<number>
          allowClear
          placeholder="年份"
          aria-label="年份"
          value={year}
          onChange={(value) => setYear(value)}
          options={(papers ?? []).map((item) => ({ label: String(item.year), value: item.year }))}
        />
        <Select<string>
          allowClear
          placeholder="题型"
          aria-label="题型"
          value={kind}
          onChange={(value) => setKind(value)}
          options={KINDS[subject]}
        />
        <Select<string>
          allowClear
          showSearch
          placeholder="考点"
          aria-label="考点"
          value={topic}
          onChange={(value) => setTopic(value)}
          options={topicGroups(topics ?? [])}
        />
      </div>
      <div className="bank-filter-actions">
        <Button type="primary" icon={<ThunderboltOutlined />} loading={drawing} onClick={() => void draw()}>
          随机一题
        </Button>
        {walk.pages.length > 0 && (
          <Button onClick={() => setWalk({ pages: [], at: -1 })}>重新开始</Button>
        )}
      </div>
      {failed && <Alert type="warning" showIcon title="题库读不出来，确认后端已导入真题。" />}
      {notice && <Alert type="info" showIcon title={notice} />}
      {query.trim() !== "" && (
        <div className="bank-search">
          {!shown && <Spin className="learning-loading" />}
          {shown?.error && <Alert type="warning" showIcon title={shown.error} />}
          {shown && !shown.error && shown.hits.length === 0 && (
            <Alert
              type="info"
              showIcon
              title={`没有找到和「${shown.query}」相关的题，换个说法或放宽筛选。`}
            />
          )}
          {shown && shown.hits.length > 0 && (
            <>
              <p className="bank-search-note">
                找到 {shown.total} 道
                {shown.semantic ? "（关键词和语义一起排的序）" : "（只用了关键词）"}
              </p>
              <ul className="bank-search-list">
                {shown.hits.map((hit) => (
                  <li key={hit.question.id}>
                    <button type="button" onClick={() => void openFound(hit.question)}>
                      <span className="bank-search-title">
                        {questionTitle(hit.question)}
                        <Tag className={`bank-match bank-match-${hit.matched}`}>
                          {matchedLabel(hit.matched)}
                        </Tag>
                      </span>
                      <span className="bank-search-stem">{preview(hit.question.stem)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {page ? (
        <QuestionPage
          key={`${page.section.id}:${page.questions[0]?.id}`}
          page={page}
          results={results}
          seed={seed}
          vision={vision}
          onSubmit={attempt}
          onReset={reset}
          onAsk={onAsk}
          onBookmark={onBookmark}
          onPrev={
            walk.at > 0 ? () => setWalk((current) => ({ ...current, at: current.at - 1 })) : undefined
          }
          onNext={drawNext}
          active={tab === "practice"}
        />
      ) : drawing ? (
        <Spin className="learning-loading" />
      ) : query.trim() !== "" ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="点一条搜索结果打开这道题" />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="点「随机一题」，从历年真题里抽一道" />
      )}
    </div>
  );

  const papersPane = paper && paperPage ? (
    <div className="bank-pane">
      <div className="bank-paper-head">
        <Button type="link" onClick={() => setPaper(undefined)}>
          ← 试卷列表
        </Button>
        <strong>{paper.detail.paper.title}</strong>
        <span className="bank-paper-meta">
          {paper.detail.paper.questions} 题
          {paper.detail.paper.score_total ? ` · ${paper.detail.paper.score_total} 分` : ""}
        </span>
      </div>
      <QuestionPage
        key={`${paperPage.section.id}:${paperPage.questions[0]?.id}`}
        page={paperPage}
        results={results}
        vision={vision}
        onSubmit={attempt}
        onReset={reset}
        onAsk={onAsk}
        onBookmark={onBookmark}
        onPrev={paper.at > 0 ? () => setPaper({ detail: paper.detail, at: paper.at - 1 }) : undefined}
        onNext={
          paper.at < paperPages.length - 1
            ? () => setPaper({ detail: paper.detail, at: paper.at + 1 })
            : undefined
        }
        active={tab === "papers"}
      />
      <nav className="bank-numberbar" aria-label="题号">
        {paperPages.map((item, index) => {
          const done = item.questions.every((question) => results[question.id]);
          const number = item.questions[0].number;
          return (
            <button
              key={item.section.id}
              type="button"
              className={`bank-number${index === paper.at ? " is-current" : ""}${done ? " is-done" : ""}`}
              aria-label={`跳到第 ${number} 题`}
              aria-current={index === paper.at ? "true" : undefined}
              onClick={() => setPaper({ detail: paper.detail, at: index })}
            >
              {number}
            </button>
          );
        })}
      </nav>
    </div>
  ) : (
    <div className="bank-pane">
      {notice && <Alert type="info" showIcon title={notice} />}
      {paperBusy && <Spin className="learning-loading" />}
      {!paperBusy && !allPapers && !failed && <Spin className="learning-loading" />}
      {failed && <Alert type="warning" showIcon title="题库读不出来，确认后端已导入真题。" />}
      {allPapers?.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="题库里还没有导入试卷" />}
      {(allPapers ?? []).length > 0 &&
        SUBJECTS.map((item) => {
          const list = (allPapers ?? []).filter((entry) => entry.subject === item.id);
          if (list.length === 0) return null;
          return (
            <section key={item.id} className="bank-paper-group">
              <h4>{item.label}</h4>
              <div className="bank-paper-years">
                {list.map((entry) => (
                  <Button key={entry.id} onClick={() => void openPaper(entry.id)} disabled={paperBusy}>
                    {entry.year}
                  </Button>
                ))}
              </div>
            </section>
          );
        })}
    </div>
  );

  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement="right"
      size="min(560px, 100vw)"
      title="历年真题"
      className="learning-drawer bank-drawer"
    >
      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as Tab)}
        items={[
          { key: "practice", label: "练习", children: practice },
          { key: "papers", label: "试卷", children: papersPane },
          { key: "exam", label: "模拟考", children: <BankExamPanel /> },
          { key: "stats", label: "规律", children: <BankStatsView /> },
        ]}
      />
    </Drawer>
  );
}
