import { CameraOutlined, EditOutlined, LeftOutlined, RightOutlined, SaveOutlined } from "@ant-design/icons";
import { Alert, Button, Input, Modal, Progress, Tag } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";

import { useExamCountdown } from "../../hooks/useExamCountdown";
import { useSwipe } from "../../hooks/useSwipe";
import { useWindowWidth } from "../../hooks/useWindowWidth";
import {
  type Exam,
  type ExamAnswer,
  type ExamDetail,
  type ExamPage,
  type SaveAnswerInput,
  chosenOf,
  examPages,
  fetchExam,
  formatRemaining,
  gradeExam,
  hasAnswer,
  saveExamAnswer,
  saveExamBoard,
  saveExamObservation,
  submitExam,
  unansweredCount,
  TIME_WARNING_SECONDS,
} from "../../lib/bankExam";
import { ExamBehaviorRecorder } from "../../lib/examBehavior";
import { kindLabel, isChoice, isGrouped, isMultiple, questionTitle, type Subject } from "../../lib/bank";
import { prepareImage } from "../../lib/images";
import { BankMarkdown, ChoiceOptions, MaterialBlock, PartBLegend, QuestionImages } from "../BankParts";
import { Loading, LoadingInline } from "../Loading";
import { NumberStrip } from "../NumberStrip";
import { ExamBoard } from "./ExamBoard";

/** 作答防抖：打字停下来 800 毫秒再存，切题和交卷前强制 flush。 */
const SAVE_DEBOUNCE_MS = 800;

type SaveState = "idle" | "saving" | "saved" | "failed";

function blankAnswer(questionId: string): ExamAnswer {
  return { question_id: questionId, choice: null, text: null, image_path: null, elapsed_ms: null };
}

interface ExamRoomProps {
  detail: ExamDetail;
  onExit: () => void;
  /** 交卷（含逐题批改）结束后把考试交给成绩页；`note` 是给学生的补一句说明。 */
  onSubmitted: (exam: Exam, note?: string) => void;
}

/** 考场：倒计时、题号定位、作答即存、交卷后逐题批改。全程不显示对错和答案。 */
export function ExamRoom({ detail, onExit, onSubmitted }: ExamRoomProps) {
  const exam = detail.exam;
  const pages = useMemo(() => examPages(detail), [detail]);
  const [answers, setAnswers] = useState<Record<string, ExamAnswer>>(() =>
    Object.fromEntries(detail.answers.map((answer) => [answer.question_id, answer])),
  );
  const [index, setIndex] = useState(0);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [grading, setGrading] = useState<{ done: number; total: number }>();
  const [error, setError] = useState<string>();
  const [preparing, setPreparing] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);
  const [boardImage, setBoardImage] = useState<string>();
  const [enter, setEnter] = useState<"next" | "prev">();
  /** 与样式里 .exam-numbers 改成横排的断点一致：窄窗口换成一行横滑的题号条。 */
  const narrow = useWindowWidth() <= 768;
  const main = useRef<HTMLElement>(null);
  const { left, sync } = useExamCountdown(exam.remaining_seconds);
  const pending = useRef(new Map<string, Omit<SaveAnswerInput, "question_id">>());
  const timer = useRef<number>(undefined);
  const marks = useRef<Record<string, number>>({});
  const spent = useRef<Record<string, number>>({});
  const behavior = useRef(new ExamBehaviorRecorder());
  const boardQuestion = useRef<string>(undefined);
  const file = useRef<HTMLInputElement>(null);
  // 交卷确认框的 OK 按钮在 loading 生效前可能被连点两次。
  const submitLock = useRef(false);
  const locked = submitting || grading !== undefined;

  const page: ExamPage | undefined = pages[index];

  // 作答区和答案图片区自己要拖选、滚动，不当翻页。
  useSwipe(main, {
    enabled: !locked && !boardOpen && !confirmOpen,
    ignore: (target) => target instanceof Element && target.closest(".bank-text") !== null,
    onSwipe: (direction) => go(direction === "left" ? index + 1 : index - 1),
    canSwipe: (direction) => (direction === "left" ? index < pages.length - 1 : index > 0),
  });

  /** 一道题上实际停留的时间：离开、flush、交卷时各记一次。 */
  function elapsed(questionId: string): number {
    const now = performance.now();
    const last = marks.current[questionId] ?? now;
    marks.current[questionId] = now;
    spent.current[questionId] = (spent.current[questionId] ?? 0) + Math.round(now - last);
    return spent.current[questionId];
  }

  async function flush(): Promise<boolean> {
    window.clearTimeout(timer.current);
    const items = [...pending.current.entries()];
    pending.current.clear();
    if (items.length === 0) return true;
    setSaveState("saving");
    try {
      for (const [questionId, input] of items) {
        await saveExamAnswer(exam.id, {
          ...input,
          question_id: questionId,
          elapsed_ms: elapsed(questionId),
          observation: behavior.current.value(questionId, performance.now()) ?? undefined,
        });
      }
      setSaveState("saved");
      return true;
    } catch (failure) {
      // 没存上的放回队列，切题或交卷时会再试。
      for (const [questionId, input] of items) {
        if (!pending.current.has(questionId)) pending.current.set(questionId, input);
      }
      setSaveState("failed");
      setError(failure instanceof Error ? failure.message : "作答没保存上，检查后端连接。");
      return false;
    }
  }

  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });

  useEffect(() => {
    const questionId = pages[index]?.question.id;
    if (questionId) marks.current[questionId] = performance.now();
  }, [index, pages]);

  // 每道题的实际停留时间由行为记录器算：切题、切后台、交卷都不漏。
  useEffect(() => {
    const questionId = pages[index]?.question.id;
    if (!questionId) return;
    const recorder = behavior.current;
    recorder.enter(questionId, performance.now());
    return () => recorder.leave(questionId, performance.now());
  }, [index, pages]);

  useEffect(
    () => () => {
      if (pending.current.size > 0) void flushRef.current();
    },
    [],
  );

  // 切回前台时以服务端的剩余时间为准，本地暂停的那段不算进显示。
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === "hidden") {
        const questionId = pages[index]?.question.id;
        if (questionId) {
          behavior.current.focusAway(questionId, performance.now());
          const value = behavior.current.value(questionId, performance.now());
          // 切走前尽量把这一段停留存下来；页面被系统冻结时请求可能发不出去，不挡任何操作。
          if (value) void saveExamObservation(exam.id, questionId, value).catch(() => undefined);
        }
        return;
      }
      const questionId = pages[index]?.question.id;
      if (questionId) behavior.current.enter(questionId, performance.now());
      fetchExam(exam.id).then(
        (latest) => sync(latest.exam.remaining_seconds),
        () => undefined,
      );
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [exam.id, index, pages, sync]);

  function queue(questionId: string, patch: Omit<SaveAnswerInput, "question_id">) {
    pending.current.set(questionId, { ...pending.current.get(questionId), ...patch });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flushRef.current(), SAVE_DEBOUNCE_MS);
  }

  function go(to: number) {
    if (locked || to < 0 || to >= pages.length || to === index) return;
    elapsed(pages[index].question.id);
    void flush();
    setEnter(to > index ? "next" : "prev");
    setIndex(to);
  }

  function pick(questionId: string, choice: number, multiple: boolean) {
    if (locked) return;
    const current = chosenOf(answers[questionId]);
    const next = multiple
      ? current.includes(choice)
        ? current.filter((item) => item !== choice)
        : [...current, choice].sort((a, b) => a - b)
      : [choice];
    // 多选至少留一个：空数组会被后端拒绝，而失败的保存会一直重试、把交卷卡住。
    if (next.length === 0) return;
    behavior.current.choice(questionId, multiple ? next : next[0], performance.now());
    setAnswers((state) => ({
      ...state,
      [questionId]: { ...(state[questionId] ?? blankAnswer(questionId)), choice: next },
    }));
    queue(questionId, { choice: multiple ? next : next[0] });
  }

  function write(questionId: string, text: string) {
    if (locked) return;
    behavior.current.text(questionId, text, performance.now());
    setAnswers((state) => ({
      ...state,
      [questionId]: { ...(state[questionId] ?? blankAnswer(questionId)), text },
    }));
    queue(questionId, { text });
  }

  async function uploadImage(questionId: string, picked: File) {
    setPreparing(true);
    setError(undefined);
    try {
      const prepared = await prepareImage(picked);
      behavior.current.image(questionId, performance.now());
      setAnswers((state) => ({
        ...state,
        [questionId]: { ...(state[questionId] ?? blankAnswer(questionId)), image_path: "pending" },
      }));
      queue(questionId, { image: prepared.url });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "这张图片读不出来");
    } finally {
      setPreparing(false);
    }
  }

  function openBoard() {
    const questionId = pages[index]?.question.id;
    if (!questionId || locked) return;
    boardQuestion.current = questionId;
    behavior.current.leave(questionId, performance.now());
    setBoardOpen(true);
  }

  function closeBoard(snapshot: { image: string; strokes: number; ms: number } | null) {
    const questionId = boardQuestion.current;
    if (questionId) behavior.current.enter(questionId, performance.now());
    if (snapshot && questionId) {
      behavior.current.board(questionId, snapshot.strokes, snapshot.ms);
      setBoardImage(snapshot.image);
      // 先存一版，万一没交卷就关掉页面，草稿也不会全丢；交卷时还会再交最后一版。
      void saveExamBoard(exam.id, snapshot.image).catch(() => undefined);
    }
    setBoardOpen(false);
  }

  function toggleMark(questionId: string) {
    if (locked) return;
    setMarked((current) => {
      const next = new Set(current);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (locked) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        go(index - 1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        go(index + 1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function submit() {
    if (submitLock.current) return;
    submitLock.current = true;
    try {
      setConfirmOpen(false);
      setSubmitting(true);
      setError(undefined);
      if (page) elapsed(page.question.id);
      const saved = await flush();
      if (!saved) {
        setSubmitting(false);
        return;
      }
      // 行为上报是尽力而为：漏一两道题也不能把交卷卡住。
      const now = performance.now();
      await Promise.allSettled(
        behavior.current.ids().map((questionId) => {
          const value = behavior.current.value(questionId, now);
          return value ? saveExamObservation(exam.id, questionId, value) : Promise.resolve();
        }),
      );
      let result: Awaited<ReturnType<typeof submitExam>>;
      try {
        result = await submitExam(exam.id, boardImage);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "交卷失败，请稍后再试");
        setSubmitting(false);
        return;
      }
      // 超时不额外提示：成绩页的表头会标「超时交卷」。
      if (result.pending.length === 0) {
        setSubmitting(false);
        onSubmitted(result.exam);
        return;
      }
      const total = result.pending.length;
      setGrading({ done: 0, total });
      try {
        const graded = await gradeExam(exam.id, (progress) =>
          setGrading({ done: total - progress.remaining, total }),
        );
        onSubmitted(graded);
      } catch (failure) {
        // 卷子已经交上去了，批不完也不能把学生留在考场里。
        const why = failure instanceof Error ? failure.message : "批改中断了";
        onSubmitted(result.exam, `${why}。成绩页可以继续批改。`);
      } finally {
        setSubmitting(false);
        setGrading(undefined);
      }
    } finally {
      submitLock.current = false;
    }
  }

  if (!page) {
    return (
      <section className="exam-overlay" role="dialog" aria-modal="true" aria-label="模拟考试">
        <Alert type="warning" showIcon title="这场考试没有题目。" />
        <Button onClick={onExit}>返回</Button>
      </section>
    );
  }

  const question = page.question;
  const answer = answers[question.id];
  const missing = unansweredCount(pages, answers);
  const grouped = isGrouped(page.section.kind);
  const blank = grouped && page.section.material?.includes("{{") === true;
  const answered = pages.filter((item) => hasAnswer(answers[item.question.id])).length;
  const choiceQuestion = isChoice(question.kind);
  const multiple = isMultiple(question.kind);
  const warning = left <= TIME_WARNING_SECONDS;

  return (
    <section className="exam-overlay exam-room" role="dialog" aria-modal="true" aria-label="模拟考试" aria-busy={locked || undefined}>
      <header className="exam-top">
        <div className="exam-top-main">
          <strong className="exam-title" title={exam.title}>
            {exam.title}
          </strong>
          <span className="exam-meta">
            {exam.questions} 题 · {exam.total_score} 分 · 已答 {answered}/{pages.length}
          </span>
        </div>
        <div className="exam-top-actions">
          <span className="exam-save" aria-live="polite">
            {saveState === "saving" && (
              <>
                <SaveOutlined /> 保存中…
              </>
            )}
            {saveState === "saved" && "已保存"}
            {saveState === "failed" && <span className="exam-save-failed">没保存上</span>}
          </span>
          <span className={`exam-clock${warning ? " is-warning" : ""}`} aria-label="剩余时间">
            {formatRemaining(left)}
          </span>
          <Button type="primary" danger disabled={locked} onClick={() => setConfirmOpen(true)}>
            交卷
          </Button>
          <Button icon={<EditOutlined />} disabled={locked} onClick={openBoard}>
            草稿
          </Button>
          <Button onClick={onExit} disabled={submitting}>
            退出
          </Button>
        </div>
      </header>

      <div className="exam-body">
        <main
          key={question.id}
          ref={main}
          className={`exam-main${enter ? ` page-turn-${enter}` : ""}`}
        >
          <div className="exam-question-head">
            <h3>{questionTitle(question)}</h3>
            <div className="bank-head-tags">
              <Tag>{kindLabel(exam.subject as Subject, question.kind)}</Tag>
              <span className="bank-score">{question.score ?? 0} 分</span>
              <Button
                size="small"
                type={marked.has(question.id) ? "primary" : "default"}
                aria-pressed={marked.has(question.id)}
                disabled={locked}
                onClick={() => toggleMark(question.id)}
              >
                {marked.has(question.id) ? "已标记" : "标记待检查"}
              </Button>
            </div>
          </div>

          {page.section.material && (
            <MaterialBlock title={page.section.title} material={page.section.material} blanks={blank} />
          )}
          {page.section.instructions && <p className="bank-instructions">{page.section.instructions}</p>}

          {page.section.kind === "part_b" && <PartBLegend options={question.options} />}

          {question.stem && !(blank && question.stem.includes("见材料")) && (
            <div className="bank-stem">
              <BankMarkdown text={question.stem} />
            </div>
          )}
          <QuestionImages question={question} />

          {choiceQuestion ? (
            question.options.length > 0 ? (
              <ChoiceOptions
                question={question}
                picked={chosenOf(answer)}
                onPick={(choice) => pick(question.id, choice, multiple)}
                disabled={locked}
              />
            ) : (
              <p className="bank-note">这道题的选项在原图里，考场上先跳过，交卷后看答案再补。</p>
            )
          ) : (
            <div className="bank-text">
              <Input.TextArea
                autoSize={{ minRows: 6, maxRows: 16 }}
                aria-label={`第 ${question.number} 题的作答`}
                placeholder="写下你的答案，作答会自动保存。"
                value={answer?.text ?? ""}
                disabled={locked}
                // 触屏上作答框一获得焦点样式就把它排到最上面（bank-exam.css），滚动位置要同时归零，
                // 否则它排上去了、视口还停在下面。
                onFocus={() => {
                  if (main.current) main.current.scrollTop = 0;
                }}
                onChange={(event) => write(question.id, event.target.value)}
              />
              <div className="exam-image-row">
                <Button
                  icon={<CameraOutlined />}
                  disabled={locked || preparing}
                  onClick={() => file.current?.click()}
                >
                  {answer?.image_path ? "换一张答案图片" : "上传答案图片"}
                </Button>
                {answer?.image_path && <Tag color="success">已上传答案图片</Tag>}
                {preparing && <LoadingInline>处理图片</LoadingInline>}
                <input
                  ref={file}
                  className="bank-grade-file"
                  type="file"
                  accept="image/*"
                  aria-label="选择答案图片"
                  onChange={(event) => {
                    const picked = event.target.files?.[0];
                    event.target.value = "";
                    if (picked) void uploadImage(question.id, picked);
                  }}
                />
              </div>
            </div>
          )}

          {error && (
            <Alert
              type="warning"
              showIcon
              title={error}
              action={
                saveState === "failed" ? (
                  <Button
                    size="small"
                    disabled={locked}
                    onClick={() => {
                      setError(undefined);
                      void flush();
                    }}
                  >
                    重试保存
                  </Button>
                ) : undefined
              }
            />
          )}
        </main>

        {!narrow && (
          <nav className="exam-numbers" aria-label="题号">
            {pages.map((item, at) => {
              const classes = [
                "exam-number",
                at === index ? "is-current" : "",
                hasAnswer(answers[item.question.id]) ? "is-answered" : "",
                marked.has(item.question.id) ? "is-marked" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <button
                  key={item.question.id}
                  type="button"
                  className={classes}
                  aria-label={`第 ${item.question.number} 题${marked.has(item.question.id) ? "（已标记）" : ""}`}
                  aria-current={at === index ? "true" : undefined}
                  onClick={() => go(at)}
                >
                  {item.question.number}
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {narrow && (
        <NumberStrip
          label="题号"
          sheetTitle="全部题号"
          progress={`${answered} / ${pages.length}`}
          chipClass="exam-number"
          items={pages.map((item, at) => ({
            key: item.question.id,
            label: item.question.number,
            aria: `第 ${item.question.number} 题${marked.has(item.question.id) ? "（已标记）" : ""}`,
            current: at === index,
            state: [
              hasAnswer(answers[item.question.id]) ? "is-answered" : "",
              marked.has(item.question.id) ? "is-marked" : "",
            ]
              .filter(Boolean)
              .join(" "),
          }))}
          onSelect={go}
        />
      )}

      <footer className="exam-foot">
        <Button icon={<LeftOutlined />} disabled={index === 0 || locked} onClick={() => go(index - 1)}>
          上一题
        </Button>
        <span className="exam-foot-count">
          {index + 1} / {pages.length}
          {marked.size > 0 && ` · 标记 ${marked.size}`}
        </span>
        <Button
          icon={<RightOutlined />}
          iconPlacement="end"
          disabled={index >= pages.length - 1 || locked}
          onClick={() => go(index + 1)}
        >
          下一题
        </Button>
      </footer>

      <Modal
        open={confirmOpen}
        title="交卷"
        okText="确认交卷"
        cancelText="再检查一下"
        confirmLoading={submitting}
        onOk={() => void submit()}
        onCancel={() => setConfirmOpen(false)}
      >
        <p>{missing > 0 ? `还有 ${missing} 题没作答，交卷后不能再改。` : "题目都答过了，交卷后不能再改。"}</p>
        {warning && <p className="grade-note">时间不多了，交卷后按服务端记录的用时判是否超时。</p>}
      </Modal>

      {boardOpen && <ExamBoard number={page.question.number} onClose={closeBoard} />}

      {grading && (
        <div className="exam-grading" role="status" aria-live="polite">
          <Loading size={32} />
          <p>
            正在批改主观题：第 {Math.min(grading.done + 1, grading.total)} / {grading.total} 题
          </p>
          <Progress percent={Math.round((grading.done / grading.total) * 100)} showInfo={false} />
        </div>
      )}
    </section>
  );
}
