import { FullscreenExitOutlined, FullscreenOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { Alert, Button, Drawer, Empty, Input, Tabs } from "antd";
import { useEffect, useRef, useState } from "react";
import "../styles/bank.css";
import "../styles/bank-layout.css";
import "../styles/bank-exam.css";

import { useBankSearch } from "../hooks/useBankSearch";
import { useWindowWidth } from "../hooks/useWindowWidth";
import {
  type Attempt,
  type BankPaper,
  type BankQuestion,
  type Page,
  type Subject,
  drawQuestion,
  fetchPapers,
  fetchQuestion,
  loadPage,
  newAttemptId,
  submitAttempt,
} from "../lib/bank";
import { type ChapterTopics, fetchTopics } from "../lib/bankStats";
import { type BankMode, effectiveBankMode, getPreferences, updatePreferences } from "../lib/prefs";
import { BankExamPanel } from "./BankExamPanel";
import { BankFilters } from "./BankFilters";
import { BankPapers } from "./BankPapers";
import { QuestionPage, type SubmitInput } from "./BankQuestion";
import { BankSearchList } from "./BankSearchList";
import { BankStatsView } from "./BankStatsView";
import { LoadingBlock } from "./Loading";

type Tab = "practice" | "papers" | "exam" | "stats";

interface BankPanelProps {
  open: boolean;
  onClose: () => void;
  /** 新开一个快捷提问（浮在面板上）；examId 是成绩页来的，全屏时能回到这场考试。 */
  onAsk: (text: string, examId?: string) => void;
  /** 收藏到笔记本（没开学习存储时不传）。 */
  onBookmark?: (text: string) => void;
  /** 错题本里「再批一次」要直接打开某道题的批改。 */
  target?: { questionId: string; text: string };
  onTargetUsed?: () => void;
  /** 当前模型能不能看图（决定批改能不能收答案图片）。 */
  vision?: boolean;
  /** 后端配了嵌入服务：搜索走混合检索，否则只按关键词。 */
  embedding?: boolean;
  /** 偏好里的窗口摆法；外面不传就自己读写偏好。 */
  bankMode?: BankMode;
  onBankMode?: (mode: BankMode) => void;
}

/** 和侧栏、画板的宽窗口分界一致：窄于它抽屉本来就铺满，不再给全屏按钮。 */
const WIDE_MIN_WIDTH = 768;
/** 窄于它（手机）筛选收成摘要行。 */
const COMPACT_MAX_WIDTH = 560;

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
  bankMode,
  onBankMode,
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
  const [enter, setEnter] = useState<"next" | "prev">();
  const [filterSheet, setFilterSheet] = useState(false);
  const [localMode, setLocalMode] = useState(() => getPreferences().bankMode);
  /** 切换摆法时在 a / b 之间轮换，让同一个淡入缩放动画每次都重新播。 */
  const [switches, setSwitches] = useState(0);
  const drawRequest = useRef<AbortController>(undefined);

  const width = useWindowWidth();
  const wide = width >= WIDE_MIN_WIDTH;
  const compact = width < COMPACT_MAX_WIDTH;
  const mode = effectiveBankMode(bankMode ?? localMode, wide);
  const search = useBankSearch(open && tab === "practice", subject, embedding);

  function toggleMode() {
    const next: BankMode = mode === "full" ? "side" : "full";
    setLocalMode(next);
    setSwitches((count) => count + 1);
    if (onBankMode) onBankMode(next);
    else updatePreferences({ ...getPreferences(), bankMode: next });
  }

  // 换科目要连筛选一起清掉，否则会拿上一科的题型、考点去查新科目。
  function changeSubject(value: Subject) {
    setSubject(value);
    setYear(undefined);
    setKind(undefined);
    setTopic(undefined);
    setWalk({ pages: [], at: -1 });
    setNotice(undefined);
    setFailed(false);
    search.clear();
  }

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void Promise.all([fetchPapers(subject, controller.signal), fetchTopics(subject, controller.signal)]).then(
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

  const page = walk.pages[walk.at];

  async function attempt(question: BankQuestion, input: SubmitInput) {
    const result = await submitAttempt({ question_id: question.id, attempt_id: newAttemptId(), ...input });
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
      setEnter("next");
      setWalk((current) => ({ pages: [...current.pages, loaded], at: current.pages.length }));
    } catch (failure) {
      if (!controller.signal.aborted) {
        setNotice(failure instanceof Error ? failure.message : "取题失败，检查后端是否已导入题库。");
      }
    } finally {
      if (!controller.signal.aborted) setDrawing(false);
    }
  }

  /** 点一条搜索结果：接在抽过的题后面，方向键照样能往回翻。 */
  async function openFound(question: BankQuestion) {
    try {
      const loaded = await loadPage(question);
      setEnter("next");
      setWalk((current) => ({ pages: [...current.pages, loaded], at: current.pages.length }));
    } catch {
      setNotice("这道题打不开，可能题库换过了。");
    }
  }

  function back() {
    setEnter("prev");
    setWalk((current) => ({ ...current, at: current.at - 1 }));
  }

  const searchBox = (
    <Input
      allowClear
      value={search.query}
      onChange={(event) => search.setQuery(event.target.value)}
      placeholder={embedding ? "描述题意找题，如「先换元再求极限」" : "搜题干里的关键词"}
      aria-label="搜索真题"
      prefix={<span className="bank-search-icon">🔍</span>}
    />
  );
  const searching = search.query.trim() !== "";

  const practice = (
    <div className="bank-pane is-docked has-actions-dock">
      <BankFilters
        subject={subject}
        year={year}
        kind={kind}
        topic={topic}
        papers={papers}
        topics={topics}
        compact={compact}
        search={searchBox}
        sheetOpen={filterSheet}
        onSheetOpen={setFilterSheet}
        onSubject={changeSubject}
        onYear={setYear}
        onKind={setKind}
        onTopic={setTopic}
      />
      <div className="bank-filter-actions">
        <Button type="primary" icon={<ThunderboltOutlined />} loading={drawing} onClick={() => void draw()}>
          随机一题
        </Button>
        {walk.pages.length > 0 && <Button onClick={() => setWalk({ pages: [], at: -1 })}>重新开始</Button>}
      </div>
      {failed && <Alert type="warning" showIcon title="题库读不出来，确认后端已导入真题。" />}
      {notice && <Alert type="info" showIcon title={notice} />}
      {searching && <BankSearchList shown={search.shown} onOpen={(question) => void openFound(question)} />}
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
          onPrev={walk.at > 0 ? back : undefined}
          onNext={() => void draw()}
          active={open && tab === "practice"}
          enter={enter}
          turning={drawing}
        />
      ) : drawing ? (
        <LoadingBlock label="正在抽题" />
      ) : searching ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="点一条搜索结果打开这道题" />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="点「随机一题」，从历年真题里抽一道" />
      )}
    </div>
  );

  const modeLabel = mode === "full" ? "退出全屏" : "全屏显示";
  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement="right"
      size={mode === "full" ? "100vw" : "min(560px, 100vw)"}
      title="历年真题"
      className={`learning-drawer bank-drawer${mode === "full" ? " is-full" : ""}`}
      extra={
        wide ? (
          <Button
            type="text"
            className="bank-mode-toggle"
            icon={mode === "full" ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            aria-label={modeLabel}
            title={modeLabel}
            onClick={toggleMode}
          />
        ) : undefined
      }
    >
      <div className="bank-body" data-switch={switches === 0 ? undefined : switches % 2 === 0 ? "a" : "b"}>
        <Tabs
          activeKey={tab}
          onChange={(key) => setTab(key as Tab)}
          items={[
            { key: "practice", label: "练习", children: practice },
            {
              key: "papers",
              label: "试卷",
              children: (
                <BankPapers
                  active={open && tab === "papers"}
                  results={results}
                  vision={vision}
                  onSubmit={attempt}
                  onReset={reset}
                  onAsk={onAsk}
                  onBookmark={onBookmark}
                />
              ),
            },
            { key: "exam", label: "模拟考", children: <BankExamPanel onAsk={onAsk} active={open} /> },
            { key: "stats", label: "规律", children: <BankStatsView /> },
          ]}
        />
      </div>
    </Drawer>
  );
}
