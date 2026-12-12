import { FullscreenExitOutlined, FullscreenOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { Alert, Button, Empty, Input, Switch, Tabs } from "antd";
import { useEffect, useRef, useState } from "react";
import "../styles/bank.css";
import "../styles/bank-layout.css";
import "../styles/bank-exam.css";

import { useBankSearch } from "../hooks/useBankSearch";
import { useQuestionMarks } from "../hooks/useQuestionMarks";
import { useMediaQuery } from "../hooks/useMediaQuery";
import type { BankFilters as ActionBankFilters } from "../lib/actions";
import {
  type Attempt,
  type BankPaper,
  type BankQuestion,
  type MarkKind,
  type Page,
  type Subject,
  drawQuestion,
  fetchPapers,
  fetchQuestion,
  loadPage,
  newAttemptId,
  recommendQuestions,
  submitAttempt,
} from "../lib/bank";
import { type ChapterTopics, fetchTopics } from "../lib/bankStats";
import type { BoardStroke } from "../lib/ink";
import { type BankMode, effectiveBankMode, getPreferences, updatePreferences } from "../lib/prefs";
import { BankExamPanel } from "./BankExamPanel";
import { BankFilters } from "./BankFilters";
import { BankPapers } from "./BankPapers";
import { DraftBoard } from "./DraftBoard";
import { QuestionPage, type SubmitInput } from "./BankQuestion";
import { BankSearchList } from "./BankSearchList";
import { BankStatsView } from "./BankStatsView";
import { StudyPanel } from "./StudyPanel";
import { LoadingBlock } from "./Loading";

type Tab = "practice" | "papers" | "exam" | "stats";

interface BankPanelProps {
  open: boolean;
  onClose: () => void;
  /** 新开一个快捷提问（浮在面板上）；examId 是成绩页来的，images 是题目自带的题图。 */
  onAsk: (text: string, examId?: string, images?: File[]) => void;
  onPractice?: (topic: string) => void;
  /** 收藏到笔记本（没开学习存储时不传）。 */
  onBookmark?: (text: string) => void;
  /** 错题本里「再批一次」要直接打开某道题的批改。 */
  target?: { questionId: string; text: string };
  onTargetUsed?: () => void;
  /** 打开时要直接落到的页签（欢迎页「做一套模拟考」、AI 建议）；落过之后调 `onTabUsed`。 */
  requestedTab?: Tab;
  onTabUsed?: () => void;
  /** AI 建议里带的筛选：打开时预置年份 / 科目 / 考点 / 题型。 */
  requestedFilters?: ActionBankFilters;
  /** AI 建议里带的具体题号：打开时直接翻到这道题。 */
  requestedQuestion?: string;
  onRequestUsed?: () => void;
  /** 当前模型能不能看图（决定批改能不能收答案图片）。 */
  vision?: boolean;
  /** 后端配了嵌入服务：搜索走混合检索，否则只按关键词。 */
  embedding?: boolean;
  /** 偏好里的窗口摆法；外面不传就自己读写偏好。 */
  bankMode?: BankMode;
  onBankMode?: (mode: BankMode) => void;
  /** 当前页签和题号：让模型知道学生正在看哪道题（不传就什么也不报）。 */
  onContext?: (state: { tab: Tab; questionId?: string }) => void;
}

/** 和侧栏、画板的宽窗口分界一致：窄于它抽屉本来就铺满，不再给全屏按钮。 */
const SIDE_PANEL_QUERY = "(min-width: 1100px)";
/** 窄于它（手机）筛选收成摘要行。 */
const COMPACT_FILTER_QUERY = "(max-width: 559px)";

/** 侧栏「真题」：练习（随机真题）、试卷（按年份整卷）、模拟考、规律（统计）。 */
export function BankPanel({
  open,
  onClose,
  onAsk,
  onPractice,
  onBookmark,
  target,
  onTargetUsed,
  requestedTab,
  onTabUsed,
  requestedFilters,
  requestedQuestion,
  onRequestUsed,
  vision = true,
  embedding = false,
  bankMode,
  onBankMode,
  onContext,
}: BankPanelProps) {
  const [tab, setTab] = useState<Tab>("practice");
  /** 已经执行过的那次页签请求，渲染期用它去重。 */
  const [tabRequest, setTabRequest] = useState<Tab>();
  const [filterRequest, setFilterRequest] = useState<ActionBankFilters>();
  const [subject, setSubject] = useState<Subject>("politics");
  const [year, setYear] = useState<number>();
  const [kind, setKind] = useState<string>();
  const [topic, setTopic] = useState<string>();
  const [mark, setMark] = useState<MarkKind>();
  /** 打开「推荐：我的薄弱点」后随机一题改成按掌握度挑，不走年份、题型筛选。 */
  const [weak, setWeak] = useState(false);
  const [weakNote, setWeakNote] = useState<string>();
  const [papers, setPapers] = useState<BankPaper[]>();
  const [topics, setTopics] = useState<ChapterTopics[]>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [results, setResults] = useState<Record<string, Attempt>>({});
  /** 练习页签：抽过的题按顺序留着，左右方向键能往回翻。 */
  const [walk, setWalk] = useState<{ pages: Page[]; at: number }>({ pages: [], at: -1 });

  // 只报「在哪个页签、看哪道题」，不报答案和作答；上下文用不到时外面不传这个回调。
  useEffect(() => {
    onContext?.({ tab, questionId: walk.pages[walk.at]?.questions[0]?.id });
  }, [onContext, tab, walk]);
  /** 从错题本跳进来时要预填的作答。 */
  const [seed, setSeed] = useState<{ questionId: string; text: string }>();
  const [drawing, setDrawing] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [enter, setEnter] = useState<"next" | "prev">();
  /** 正在看的草稿纸；练习算一块，每份试卷各一块。 */
  const [draft, setDraft] = useState<{ key: string; title: string }>();
  /** 笔迹按草稿 key 留在这个面板里：收起草稿、翻页、换页签都不丢。 */
  const [drafts, setDrafts] = useState<Record<string, BoardStroke[]>>({});
  const [filterSheet, setFilterSheet] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) {
      setDrawing(false);
      setFilterSheet(false);
      setDraft(undefined);
    }
  }
  const [localMode, setLocalMode] = useState(() => getPreferences().bankMode);
  /** 切换摆法时在 a / b 之间轮换，让同一个淡入缩放动画每次都重新播。 */
  const [switches, setSwitches] = useState(0);
  const drawRequest = useRef<AbortController>(undefined);
  useEffect(() => () => drawRequest.current?.abort(), [open, subject]);

  const wide = useMediaQuery(SIDE_PANEL_QUERY);
  const compact = useMediaQuery(COMPACT_FILTER_QUERY);
  const mode = effectiveBankMode(bankMode ?? localMode, wide);
  const search = useBankSearch(open && tab === "practice", subject, embedding);
  const marks = useQuestionMarks(open);

  function toggleMode() {
    const next: BankMode = mode === "full" ? "side" : "full";
    setLocalMode(next);
    setSwitches((count) => count + 1);
    if (onBankMode) onBankMode(next);
    else updatePreferences({ ...getPreferences(), bankMode: next });
  }

  // 换科目要连筛选一起清掉，否则会拿上一科的题型、考点去查新科目。
  function changeSubject(value: Subject) {
    drawRequest.current?.abort();
    setDrawing(false);
    setSubject(value);
    setYear(undefined);
    setKind(undefined);
    setTopic(undefined);
    setMark(undefined);
    setWalk({ pages: [], at: -1 });
    setNotice(undefined);
    setWeakNote(undefined);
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
  }, [open, subject, reload]);

  // 起手按钮「做一套模拟考」要直接落到模拟考页签。渲染期对齐一次就够，
  // 放进 effect 会多一轮渲染，也会触发 set-state-in-effect。
  if (open && requestedTab && requestedTab !== tabRequest) {
    setTabRequest(requestedTab);
    setTab(requestedTab);
  } else if ((!open || !requestedTab) && tabRequest) {
    setTabRequest(undefined);
  }

  useEffect(() => {
    if (open && requestedTab) onTabUsed?.();
  }, [open, requestedTab, onTabUsed]);

  // 筛选也只对齐一次：同一份请求不能每次重渲染都把学生手动改过的筛选盖回去。
  if (open && requestedFilters && requestedFilters !== filterRequest) {
    setFilterRequest(requestedFilters);
    setTab("practice");
    if (requestedFilters.subject) setSubject(requestedFilters.subject);
    setYear(requestedFilters.year);
    setKind(requestedFilters.kind);
    setTopic(requestedFilters.topic);
    setWeak(false);
    setWalk({ pages: [], at: -1 });
  } else if ((!open || !requestedFilters) && filterRequest) {
    setFilterRequest(undefined);
  }

  // 筛选请求只消费一次：后面学生自己改筛选，不该被旧建议盖回去。
  useEffect(() => {
    if (open && requestedFilters && !requestedQuestion) onRequestUsed?.();
  }, [open, requestedFilters, requestedQuestion, onRequestUsed]);

  useEffect(() => {
    if (!open || !requestedQuestion) return;
    const controller = new AbortController();
    let live = true;
    fetchQuestion(requestedQuestion, controller.signal).then(
      async ({ question }) => {
        const loaded = await loadPage(question, controller.signal);
        if (!live) return;
        setTab("practice");
        setWalk({ pages: [loaded], at: 0 });
        onRequestUsed?.();
      },
      () => {
        if (!live) return;
        setNotice("找不到这道题，可能题库换过了。");
        onRequestUsed?.();
      },
    );
    return () => {
      live = false;
      controller.abort();
    };
  }, [open, requestedQuestion, onRequestUsed]);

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

  /** 按薄弱考点挑一道；题库里没题时给一句说明。 */
  async function drawRecommended(signal: AbortSignal): Promise<BankQuestion | undefined> {
    const exclude = walk.pages[walk.at]?.questions.map((question) => question.id) ?? [];
    const result = await recommendQuestions({ subject, limit: 1, exclude }, signal);
    if (signal.aborted) return undefined;
    if (result.questions.length === 0) {
      setNotice("这个科目还没有能挑的题，换个科目试试。");
      setWeakNote(undefined);
      return undefined;
    }
    setWeakNote(
      result.fallback
        ? "还没有足够记录，已随机挑题。"
        : `按你的薄弱和到期考点挑题：${result.topics.join("、")}`,
    );
    return result.questions[0];
  }

  async function draw(recommended = weak) {
    drawRequest.current?.abort();
    const controller = new AbortController();
    drawRequest.current = controller;
    setDrawing(true);
    setNotice(undefined);
    if (!recommended) setWeakNote(undefined);
    try {
      const question = recommended
        ? await drawRecommended(controller.signal)
        : await drawQuestion({ subject, year, kind, topic, mark }, controller.signal);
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
    // 正在抽的题还没回来时先取消，否则两页会先后落到同一处、顺序也说不清。
    drawRequest.current?.abort();
    setDrawing(false);
    setNotice(undefined);
    try {
      const loaded = await loadPage(question);
      setEnter("next");
      setWalk((current) => ({ pages: [...current.pages, loaded], at: current.pages.length }));
    } catch {
      setNotice("这道题打不开，可能题库换过了。");
    }
  }

  function back() {
    // 往回翻时别让还在路上的下一页把它顶掉。
    drawRequest.current?.abort();
    setDrawing(false);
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
      prefix={<span className="bank-search-icon" aria-hidden="true">🔍</span>}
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
        onMark={setMark}
        disabled={weak}
      />
      <div className="bank-filter-actions">
        <Button type="primary" icon={<ThunderboltOutlined />} loading={drawing} onClick={() => void draw()}>
          随机一题
        </Button>
        <label className="bank-weak">
          <Switch
            size="small"
            checked={weak}
            onChange={(checked) => {
              setWeak(checked);
              setWeakNote(undefined);
              // 拨开就按新的口径抽一道，别留着上一道让人以为没生效。
              if (checked) void draw(true);
            }}
          />
          <span>推荐：我的薄弱点</span>
        </label>
        {walk.pages.length > 0 && (
          <Button
            onClick={() => {
              drawRequest.current?.abort();
              setDrawing(false);
              setWalk({ pages: [], at: -1 });
            }}
          >
            重新开始
          </Button>
        )}
      </div>
      {failed && (
        <Alert
          type="warning"
          showIcon
          title="题库读不出来，确认后端已导入真题。"
          action={
            <Button
              size="small"
              onClick={() => {
                setFailed(false);
                setReload((value) => value + 1);
              }}
            >
              重试
            </Button>
          }
        />
      )}
      {notice && <Alert type="info" showIcon title={notice} />}
      {weak && weakNote && <p className="bank-note">{weakNote}</p>}
      {marks.failed && <p className="bank-note">标记没能读出来，收藏和「不确定」暂时不能改。</p>}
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
          onAsk={(text, images) => onAsk(text, undefined, images)}
          onPractice={onPractice}
          onBookmark={onBookmark}
          marks={marks.marks}
          onMark={marks.toggle}
          onPrev={walk.at > 0 ? back : undefined}
          onNext={() => void draw()}
          onBoard={() => setDraft({ key: "practice", title: "练习 · 草稿" })}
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

  const modeLabel = mode === "full" ? "侧边显示" : "铺满工作区";
  return (
    <StudyPanel
      open={open}
      onClose={onClose}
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
                  onAsk={(text, images) => onAsk(text, undefined, images)}
                  onPractice={onPractice}
                  onBookmark={onBookmark}
                  marks={marks.marks}
                  onMark={marks.toggle}
                  onBoard={(key, title) => setDraft({ key, title })}
                />
              ),
            },
            { key: "exam", label: "模拟考", children: <BankExamPanel onAsk={onAsk} active={open} /> },
            { key: "stats", label: "规律", children: <BankStatsView /> },
          ]}
        />
        {open && draft && (
          <DraftBoard
            key={draft.key}
            title={draft.title}
            strokes={drafts[draft.key] ?? []}
            onChange={(next) => setDrafts((current) => ({ ...current, [draft.key]: next }))}
            onClose={() => setDraft(undefined)}
          />
        )}
      </div>
    </StudyPanel>
  );
}
