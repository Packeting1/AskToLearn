import {
  EditOutlined,
  LeftOutlined,
  QuestionCircleOutlined,
  RightOutlined,
  StarFilled,
  StarOutlined,
} from "@ant-design/icons";
import { Alert, Button, Input } from "antd";
import { useEffect, useRef, useState } from "react";

import { useStuck } from "../hooks/useStuck";
import { useSwipe } from "../hooks/useSwipe";
import { useTeacherOptional } from "../hooks/useTeacher";

import { fetchAssist } from "../lib/api";
import { bankAssetFiles } from "../lib/bankAssets";
import {
  type Attempt,
  type BankQuestion,
  type MarkKind,
  type Page,
  askText,
  blankLabel,
  isChoice,
  isGrouped,
  isMultiple,
  pageImagePaths,
  questionNote,
  questionTitle,
  suggestedMinutes,
} from "../lib/bank";
import { teachBackPrompt, variantPrompt, wrongAnalysisPrompt } from "../lib/teaching";
import {
  AnswerReview,
  BankMarkdown,
  ChoiceOptions,
  MaterialBlock,
  PartBLegend,
  QuestionImages,
  VerifyTag,
} from "./BankParts";
import { HintPanel } from "./HintPanel";
import { BankGrade } from "./exam/BankGrade";

export interface SubmitInput {
  choice?: number | number[];
  text?: string;
  elapsed_ms?: number;
}

/** 只在作答事件里调用；抽到组件外，React Compiler 不会把计时当成渲染期读取。 */
function clockNow(): number {
  return performance.now();
}

interface QuestionPageProps {
  page: Page;
  /** 已经提交过的题的作答结果，按题目 id 存。 */
  results: Record<string, Attempt>;
  /** 失败时要抛错，页面里给出提示。 */
  onSubmit: (question: BankQuestion, input: SubmitInput) => Promise<void>;
  /** 「再试一次」清掉这道题的参考答案。 */
  onReset?: (question: BankQuestion) => void;
  /** 从错题本跳进来时预填的作答。 */
  seed?: { questionId: string; text: string };
  /** 当前模型能不能看图。 */
  vision?: boolean;
  /** 把题目连同题图交给「问问 AI」；没有图片时第二个参数为空。 */
  onAsk?: (text: string, images?: File[]) => void;
  onPractice?: (topic: string) => void;
  onBookmark?: (text: string) => void;
  /** 已有的题目标记，按题存；没有就不显示标记按钮。 */
  marks?: Record<string, MarkKind>;
  onMark?: (questionId: string, kind: MarkKind) => Promise<MarkKind | null>;
  onPrev?: () => void;
  onNext?: () => void;
  /** 打开草稿纸；不传就不显示入口。 */
  onBoard?: () => void;
  /** 页签没在前台时不要抢方向键：切到别的页签后两个页签的题都还挂载着。 */
  active?: boolean;
  /** 新页从哪边进来：下一题从右、上一题从左；第一次出现不给动效。 */
  enter?: "next" | "prev";
  /** 正在换下一页（取题还没回来）：旧页淡一点，别让人以为没反应。 */
  turning?: boolean;
}

/** 一页真题：一份材料加它的小题（完形、阅读、Part B），或单独一道题。 */
export function QuestionPage({
  page,
  results,
  onSubmit,
  onReset,
  seed,
  vision,
  onAsk,
  onPractice,
  onBookmark,
  marks,
  onMark,
  onPrev,
  onNext,
  onBoard,
  active = true,
  enter,
  turning = false,
}: QuestionPageProps) {
  const root = useRef<HTMLElement>(null);
  useSwipe(root, {
    enabled: active,
    onSwipe: (direction) => (direction === "left" ? onNext?.() : onPrev?.()),
    canSwipe: (direction) => (direction === "left" ? onNext !== undefined : onPrev !== undefined),
  });
  /** 窄屏上阅读题一次只显示一块：文章或题目。宽屏由 CSS 摆成两栏，这个状态不起作用。 */
  const [reader, setReader] = useState(false);
  const [picked, setPicked] = useState<Record<string, number[]>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // 防双击：state 更新是异步的，同一帧里的第二次点击读到的 busy 还是 false。
  const inFlight = useRef(new Set<string>());
  const groupInFlight = useRef(false);
  /** 每道题的每颗教学按钮只发一次，避免连点重复发问。 */
  const asked = useRef(new Set<string>());
  /** 刚提交、等结果回来记老师信号的题；只记这次新做的，回看历史不算。 */
  const recordPending = useRef(new Set<string>());
  /** 每题改选项次数，用来判断犹豫。 */
  const changeCounts = useRef(new Map<string, number>());
  const teacher = useTeacherOptional();
  // 页面挂载时开始计时，同一页的每一道题共用这个起点。
  const shownAt = useRef<number>(undefined);

  // 错题本跳进来时先显示预填的作答；用户一改就落到 texts 里。
  const answerText = (questionId: string) =>
    texts[questionId] ?? (seed?.questionId === questionId ? seed.text : "");

  const reading = page.section.kind === "reading";
  const grouped = page.questions.length > 1 || isGrouped(page.section.kind);
  const multiple = page.questions.some((question) => isMultiple(question.kind));
  const needsButton = grouped || multiple;
  const blanks = grouped && page.section.material?.includes("{{") === true;
  const answered = page.questions.filter((question) => results[question.id]);
  const rightCount = answered.filter((question) => results[question.id].correct === true).length;
  const score = page.questions.reduce(
    (sum, question) => sum + (results[question.id]?.correct ? (question.score ?? 0) : 0),
    0,
  );
  const totalScore = page.questions.reduce((sum, question) => sum + (question.score ?? 0), 0);

  const pending = page.questions.filter((question) => {
    if (results[question.id]) return false;
    return isChoice(question.kind)
      ? (picked[question.id]?.length ?? 0) > 0
      : answerText(question.id).trim() !== "";
  });
  const allAnswered = answered.length === page.questions.length;
  // 只在学生正在看这一页、没在换页、也没写下临时答案时计时；全部交完就不再算“卡住”。
  const stuck = useStuck(active && !turning && pending.length === 0 && !allAnswered, 120_000);
  const hintTarget = page.questions.find((question) => !results[question.id]);

  useEffect(() => {
    if (!stuck || !hintTarget || !teacher) return;
    const material = page.section.material?.slice(0, 1500).trim();
    teacher.consider({
      elapsedMs: 120_000,
      target: hintTarget.id,
      question: material ? `${material}\n\n${hintTarget.stem}` : hintTarget.stem,
      options: hintTarget.options,
      concept: hintTarget.topic,
    });
  }, [stuck, hintTarget, page.section.material, teacher]);

  /** 成组题的材料在 section 里，小题题干常常只有「见材料」；拼起来才够模型判断。 */
  function hintQuestion(question: BankQuestion): string {
    const material = page.section.material?.slice(0, 1500).trim();
    return material ? `${material}\n\n${question.stem}` : question.stem;
  }

  /** 教学提问以小题题干为主，只有「见材料」时才把材料接在后面，别让长文把题干挤掉。 */
  function teachingStem(question: BankQuestion): string {
    const stem = question.stem.trim();
    const material = page.section.material?.trim();
    if (!material || !stem.includes("见材料")) return stem || material || "";
    return `${stem}\n\n材料：${material}`;
  }

  /** 「问问 AI」把题干和这一页的题图一起带上；题图取不到也照样把文字发出去。 */
  async function askAI() {
    if (!onAsk || asking) return;
    setAsking(true);
    setNotice(undefined);
    try {
      const paths = pageImagePaths(page);
      const images = paths.length > 0 ? await bankAssetFiles(paths) : [];
      if (paths.length > 0 && images.length === 0) {
        setNotice("题图没能附上，AI 现在只看到文字。");
      }
      onAsk(askText(page, picked, results), images.length > 0 ? images : undefined);
    } finally {
      setAsking(false);
    }
  }

  function askTeaching(question: BankQuestion, result: Attempt, kind: "why" | "variant" | "teach") {
    if (!onAsk) return;
    const key = `${question.id}:${kind}`;
    if (asked.current.has(key)) return;
    asked.current.add(key);
    const input = {
      stem: teachingStem(question),
      options: question.options,
      selected: picked[question.id] ?? [],
      correct: result.answer.choices ?? [],
      concept: question.topic || result.concept,
    };
    const text =
      kind === "why" ? wrongAnalysisPrompt(input) : kind === "variant" ? variantPrompt(input) : teachBackPrompt(input);
    onAsk(text);
  }

  useEffect(() => {
    shownAt.current ??= performance.now();
  }, []);

  async function send(question: BankQuestion, input: SubmitInput) {
    if (inFlight.current.has(question.id)) return;
    inFlight.current.add(question.id);
    recordPending.current.add(question.id);
    setBusy((current) => ({ ...current, [question.id]: true }));
    setError(undefined);
    try {
      const start = shownAt.current ?? clockNow();
      await onSubmit(question, { ...input, elapsed_ms: Math.round(clockNow() - start) });
    } catch (failure) {
      recordPending.current.delete(question.id);
      setError(failure instanceof Error ? failure.message : "提交失败，请稍后再试");
    } finally {
      inFlight.current.delete(question.id);
      setBusy((current) => ({ ...current, [question.id]: false }));
    }
  }

  // 只记这次新提交的题：回看旧页时不把历史作答当成刚答错。
  useEffect(() => {
    for (const id of [...recordPending.current]) {
      const result = results[id];
      if (!result) continue;
      recordPending.current.delete(id);
      if (result.correct === null) continue;
      const question = page.questions.find((item) => item.id === id);
      if (!question) continue;
      teacher?.recordAnswer({
        concept: question.topic || result.concept,
        correct: result.correct,
        question: question.stem,
        options: question.options,
        target: id,
      });
    }
  }, [results, page.questions, teacher]);

  function pick(question: BankQuestion, index: number) {
    const current = picked[question.id] ?? [];
    // 单题单选点一下就算交了；成组的题和要多选的题先攒着，等整页一起提交。
    if (!needsButton) {
      setPicked((state) => ({ ...state, [question.id]: [index] }));
      void send(question, { choice: index });
      return;
    }
    const changes = (changeCounts.current.get(question.id) ?? 0) + 1;
    changeCounts.current.set(question.id, changes);
    if (changes >= 3) {
      teacher?.consider({
        changes,
        target: question.id,
        question: question.stem,
        options: question.options,
        concept: question.topic,
      });
    }
    setPicked((state) => {
      if (!isMultiple(question.kind)) return { ...state, [question.id]: [index] };
      const next = current.includes(index)
        ? current.filter((item) => item !== index)
        : [...current, index].sort((a, b) => a - b);
      return { ...state, [question.id]: next };
    });
  }

  async function mark(question: BankQuestion, kind: MarkKind) {
    if (!onMark) return;
    setError(undefined);
    try {
      const next = await onMark(question.id, kind);
      setNotice(next === kind ? `已标记为${kind === "star" ? "收藏" : "不确定"}` : "已取消标记");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "标记没能保存，请稍后再试");
    }
  }

  async function submitAll() {
    if (groupInFlight.current) return;
    groupInFlight.current = true;
    setSubmitting(true);
    try {
      for (const question of page.questions) {
        if (results[question.id]) continue;
        if (isChoice(question.kind)) {
          const choice = picked[question.id] ?? [];
          if (choice.length === 0) continue;
          await send(question, { choice: isMultiple(question.kind) ? choice : choice[0] });
        } else {
          const text = answerText(question.id).trim();
          if (text === "") continue;
          await send(question, { text });
        }
      }
    } finally {
      groupInFlight.current = false;
      setSubmitting(false);
    }
  }

  // 键盘操作不抢输入框：在文本框里打字时方向键和回车都归输入框。
  useEffect(() => {
    if (!active) return;
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (event.key === "ArrowLeft" && onPrev) {
        event.preventDefault();
        onPrev();
      } else if (event.key === "ArrowRight" && onNext) {
        event.preventDefault();
        onNext();
      } else if (event.key === "Enter" && needsButton && pending.length > 0) {
        event.preventDefault();
        void submitAll();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // 后端换库或筛选边界上可能给到没有题的一页；给一句说明，别让下面按下标取题直接崩。
  if (page.questions.length === 0) {
    return (
      <section className="bank-question" aria-label="真题">
        <p className="bank-status">这一页没有题目。</p>
      </section>
    );
  }

  const single = page.questions.length === 1 ? page.questions[0] : undefined;
  const heading = single
    ? questionTitle(single)
    : `${page.questions[0].year} ${page.section.title}（第 ${page.questions[0].number}–${page.questions[page.questions.length - 1].number} 题）`;

  return (
    <section
      ref={root}
      className={`bank-question${enter ? ` page-turn-${enter}` : ""}${turning ? " is-busy" : ""}`}
      aria-label="真题"
      aria-busy={turning || submitting || undefined}
    >
      <header className="bank-question-head">
        <h3>{heading}</h3>
        <div className="bank-head-tags">
          {single && <VerifyTag verify={single.verify} />}
          {single?.topic && <span className="bank-topic">{single.topic}</span>}
          {totalScore > 0 && <span className="bank-score">{totalScore} 分</span>}
          {single && (
            <span className="bank-estimate">建议 {suggestedMinutes(single)} 分钟</span>
          )}
        </div>
      </header>
      {hintTarget && (
        <HintPanel
          key={hintTarget.id}
          stuck={stuck}
          request={(level) =>
            fetchAssist({
              trigger: "hint_request",
              level,
              question: hintQuestion(hintTarget),
              options: hintTarget.options,
              concept: hintTarget.topic,
            })
          }
        />
      )}

      {/* 阅读题的文章和题目并排放在宽屏上；窄屏改成一键切换的两块，答题不用先滑过整篇文章。 */}
      <div className={`bank-reader${reading ? " is-reading" : ""}${reader ? " is-open" : ""}`}>
        {page.section.material && (
          <div className="bank-reader-article">
            <MaterialBlock title={page.section.title} material={page.section.material} blanks={blanks} />
          </div>
        )}
        <div className="bank-reader-rail">
      {page.section.instructions && <p className="bank-instructions">{page.section.instructions}</p>}

      {page.section.kind === "part_b" && <PartBLegend options={page.questions[0]?.options ?? []} />}

      {page.questions.map((question) => {
        const result = results[question.id];
        const choice = isChoice(question.kind);
        const compact = grouped && (page.section.kind === "cloze" || page.section.kind === "part_b");
        const lettersOnly = grouped && page.section.kind === "part_b";
        const placeholderStem = compact && question.stem.includes("见材料");
        return (
          <article key={question.id} className={compact ? "bank-blank" : "bank-item"}>
            {compact ? (
              <span className="bank-blank-label">{blankLabel(question)}</span>
            ) : single ? null : (
              // 单题页的题号、分值和来源已经在页头写过了，不再重复一遍。
              <div className="bank-item-head">
                <span className="bank-item-title">第 {question.number} 题</span>
                {question.score !== null && <span className="bank-score">{question.score} 分</span>}
                <VerifyTag verify={question.verify} />
              </div>
            )}
            {!placeholderStem && question.stem && (
              <div className="bank-stem">
                <BankMarkdown text={question.stem} />
              </div>
            )}
            <QuestionImages question={question} />
            {choice ? (
              <>
                <ChoiceOptions
                  question={question}
                  picked={picked[question.id] ?? []}
                  onPick={(index) => pick(question, index)}
                  result={result}
                  compact={compact}
                  lettersOnly={lettersOnly}
                  disabled={busy[question.id]}
                />
                {question.options.length === 0 && (
                  <p className="bank-note">这道题的选项在原图里，暂时不能直接点选。</p>
                )}
              </>
            ) : (
              <>
                {!result && (
                  <div className="bank-text">
                    <Input.TextArea
                      autoSize={{ minRows: 4, maxRows: 12 }}
                      aria-label={`第 ${question.number} 题的作答`}
                      placeholder="写下你的答案，提交后对参考答案。"
                      value={answerText(question.id)}
                      onChange={(event) => {
                        const value = event.target.value;
                        setTexts((current) => ({ ...current, [question.id]: value }));
                      }}
                    />
                    <Button
                      type="primary"
                      loading={busy[question.id] === true}
                      disabled={answerText(question.id).trim() === ""}
                      onClick={() => void send(question, { text: answerText(question.id) })}
                    >
                      提交
                    </Button>
                  </div>
                )}
                {result && <AnswerReview result={result} />}
                <BankGrade
                  question={question}
                  text={answerText(question.id)}
                  viewedAnswer={result !== undefined}
                  vision={vision}
                  onAsk={onAsk}
                  onRetry={() => {
                    setTexts((current) => ({ ...current, [question.id]: "" }));
                    onReset?.(question);
                  }}
                />
              </>
            )}
            {choice && result && <AnswerReview result={result} />}
            {choice && result && result.correct !== null && onAsk && (
              <div className="bank-tools">
                {onPractice && (question.topic || result.concept) && (
                  <Button type="text" size="small" onClick={() => onPractice(question.topic || result.concept || "")}>AI 短练</Button>
                )}
                {result.correct ? (
                  <Button type="text" size="small" onClick={() => askTeaching(question, result, "teach")}>
                    我讲讲
                  </Button>
                ) : (
                  <>
                    <Button type="text" size="small" onClick={() => askTeaching(question, result, "why")}>
                      为什么错
                    </Button>
                    <Button type="text" size="small" onClick={() => askTeaching(question, result, "variant")}>
                      来一道变式
                    </Button>
                  </>
                )}
              </div>
            )}
          </article>
        );
      })}
        {/* 提交条也在题目那一块里：只看文章时它不该孤零零露出来。 */}
        {needsButton && (
          <div className="bank-submit">
            <Button
              type="primary"
              loading={submitting}
              disabled={pending.length === 0}
              onClick={() => void submitAll()}
            >
              提交这一组
            </Button>
            {answered.length > 0 && (
              <span className="bank-score-summary" role="status" aria-live="polite">
                已答 {answered.length}/{page.questions.length} · 答对 {rightCount}
                {totalScore > 0 && ` · 得 ${Math.round(score * 10) / 10}/${totalScore} 分`}
              </span>
            )}
          </div>
        )}
        </div>
        {reading && (
          <button type="button" className="bank-reader-toggle" onClick={() => setReader(!reader)}>
            {reader ? "看文章" : "去答题"}
          </button>
        )}
      </div>

      {error && <Alert type="error" showIcon title={error} />}
      {notice && <p className="bank-note" role="status">{notice}</p>}

      <footer className="bank-actions">
        <div className="bank-nav">
          <Button icon={<LeftOutlined />} disabled={!onPrev} onClick={onPrev}>
            上一题
          </Button>
          <Button icon={<RightOutlined />} loading={turning} disabled={!onNext || turning} onClick={onNext}>
            下一题
          </Button>
        </div>
        <div className="bank-tools">
          {onBoard && (
            <Button
              type="text"
              className="bank-board"
              aria-label="打开草稿纸"
              title="草稿纸"
              icon={<EditOutlined />}
              onClick={onBoard}
            />
          )}
          {onAsk && (
            <Button loading={asking} onClick={() => void askAI()}>
              问问 AI
            </Button>
          )}
          {onBookmark && (
            <Button onClick={() => onBookmark(questionNote(page, picked, results))}>存到笔记本</Button>
          )}
          {single && onMark && (
            <>
              <Button
                type="text"
                className="bank-mark"
                aria-label={marks?.[single.id] === "star" ? "取消收藏这道题" : "收藏这道题"}
                aria-pressed={marks?.[single.id] === "star"}
                title={marks?.[single.id] === "star" ? "取消收藏" : "收藏"}
                icon={marks?.[single.id] === "star" ? <StarFilled /> : <StarOutlined />}
                onClick={() => void mark(single, "star")}
              />
              <Button
                type="text"
                className="bank-mark"
                aria-label={marks?.[single.id] === "unsure" ? "取消「不确定」标记" : "标为不确定"}
                aria-pressed={marks?.[single.id] === "unsure"}
                title={marks?.[single.id] === "unsure" ? "取消「不确定」" : "不确定"}
                icon={<QuestionCircleOutlined />}
                onClick={() => void mark(single, "unsure")}
              />
            </>
          )}
        </div>
      </footer>
    </section>
  );
}
