import { EllipsisOutlined, LeftOutlined } from "@ant-design/icons";
import { Alert, App as AntApp, Button, Modal, Segmented, Tag } from "antd";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  type Exam,
  type ExamDetail,
  type ExamResult as ExamResultData,
  blueprintSummary,
  createExam,
  deleteExam,
  downloadExamDocx,
  examKindLabel,
  fetchExamObservation,
  fetchExamResult,
  gradeExam,
} from "../../lib/bankExam";
import { subjectLabel, type Subject } from "../../lib/bank";
import type { QuestionBehavior } from "../../lib/examBehavior";
import { useSwipe } from "../../hooks/useSwipe";
import { RESULT_TABS, type ResultTab, clampTab } from "../../lib/examResult";
import { describeSave } from "../../lib/saveFile";
import "../../styles/bank.css";
import "../../styles/bank-exam.css";
import "../../styles/exam-result.css";
import { LoadingBlock } from "../Loading";
import { ExamPrint } from "./ExamPrint";
import { ResultAnalysis } from "./ResultAnalysis";
import { ResultMenu } from "./ResultMenu";
import { ResultMistakes } from "./ResultMistakes";
import { ResultObservation } from "./ResultObservation";
import { ResultOverview } from "./ResultOverview";

interface ExamResultProps {
  detail: ExamDetail;
  /** 交卷时带给学生的一句话（批改中断之类）。 */
  notice?: string;
  onExit: () => void;
  /** 「再考一次」新建的考试交给上层重新进考场。 */
  onRestart: (exam: Exam) => void;
  /** 在成绩页补批成功后，把交卷时那句「批改中断」的提示收掉。 */
  onGradingDone?: () => void;
  /** 当前页签的下标（见 RESULT_TABS）；不传就自己管。 */
  tab?: number;
  onTabChange?: (index: number) => void;
  /** 失分题上的「问 AI」：把预填的提问交给上层新开会话；不传就不显示按钮。 */
  onAsk?: (text: string) => void;
}

const PRINT_TOAST = "exam-print";

/** 交卷之后：分页的成绩页（总览 / 分析 / 失分题 / 观察），打印、导出和重考收在「更多」里。 */
export function ExamResult({
  detail,
  notice,
  onExit,
  onRestart,
  onGradingDone,
  tab: controlledTab,
  onTabChange,
  onAsk,
}: ExamResultProps) {
  const exam = detail.exam;
  const { message } = AntApp.useApp();
  const [result, setResult] = useState<ExamResultData>();
  const [error, setError] = useState<string>();
  const [observeError, setObserveError] = useState<string>();
  const [grading, setGrading] = useState<{ done: number; total: number }>();
  const [printing, setPrinting] = useState<"paper" | "answers">();
  const [confirmingAnswers, setConfirmingAnswers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [observing, setObserving] = useState(false);
  const [observation, setObservation] = useState(exam.observation);
  const [menuOpen, setMenuOpen] = useState(false);
  const [ownTab, setOwnTab] = useState(0);
  const autoObserved = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const scrolls = useRef<number[]>([]);
  const tab = clampTab(controlledTab ?? ownTab);

  const load = useCallback(
    (clearError = true) =>
      fetchExamResult(exam.id).then(
        (data) => {
          setResult(data);
          if (data.observation) setObservation(data.observation);
          if (clearError) setError(undefined);
        },
        (failure) => setError(failure instanceof Error ? failure.message : "成绩取不出来"),
      ),
    [exam.id],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const analyze = useCallback(
    async (regenerate = false) => {
      setObserving(true);
      setObserveError(undefined);
      try {
        const next = await fetchExamObservation(exam.id, regenerate);
        setObservation(next);
        setResult((current) =>
          current
            ? { ...current, observation: next, exam: { ...current.exam, observation: next } }
            : current,
        );
      } catch (failure) {
        setObserveError(failure instanceof Error ? failure.message : "没能生成作答观察");
      } finally {
        setObserving(false);
      }
    },
    [exam.id],
  );

  // 批改完成后主动写一次观察；失败不挡成绩页，按钮还能重试。
  useEffect(() => {
    if (autoObserved.current || observation || observing || !result) return;
    if (result.exam.status !== "graded" || result.pending.length > 0) return;
    autoObserved.current = true;
    // 放在微任务里：effect 里直接改状态会触发 set-state-in-effect 规则，也会多排一帧。
    queueMicrotask(() => void analyze());
  }, [analyze, observation, observing, result]);

  // 各页共用一个滚动容器：换页时内容整个替换，所以按页记住滚动位置，切回来原样还原。
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scrolls.current[tab] ?? 0;
  }, [tab]);

  // 手机上左右划翻页签，和真题面板、考场一套手势。
  useSwipe(scroller, {
    enabled: !menuOpen,
    onSwipe: (direction) => selectTab(tab + (direction === "left" ? 1 : -1)),
    canSwipe: (direction) => (direction === "left" ? tab < RESULT_TABS.length - 1 : tab > 0),
  });

  function selectTab(index: number) {
    const next = clampTab(index);
    if (next === tab) return;
    setOwnTab(next);
    onTabChange?.(next);
  }

  async function gradeRest() {
    if (!result) return;
    const total = result.pending.length;
    setGrading({ done: 0, total });
    try {
      await gradeExam(exam.id, (progress) => setGrading({ done: total - progress.remaining, total }));
      onGradingDone?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "批改中断了，稍后再试");
    } finally {
      setGrading(undefined);
      // 刷新分数时不要把刚写的失败原因清掉：学生需要知道为什么分数没变。
      await load(false);
    }
  }

  async function download(withAnswers: boolean) {
    setBusy(true);
    try {
      const saved = await downloadExamDocx(exam.id, withAnswers);
      if (saved.status === "saved") void message.success(describeSave(saved));
      else void message.info("已取消保存");
    } catch (failure) {
      void message.error(failure instanceof Error ? failure.message : "导出失败");
    } finally {
      setBusy(false);
    }
  }

  function startPrinting(mode: "paper" | "answers") {
    void message.open({ key: PRINT_TOAST, type: "loading", content: "正在准备打印…", duration: 0 });
    setPrinting(mode);
  }

  // iPad 上的 Tauri 弹不出系统打印，退到 Word：能在 Pages / Word 里打印，也比什么都不发生强。
  function printUnsupported() {
    const withAnswers = printing === "answers";
    setPrinting(undefined);
    void message.warning({
      key: PRINT_TOAST,
      content: "这台设备打不开系统打印，已改为导出 Word，可以在 Word 或 Pages 里打印。",
      duration: 5,
    });
    void download(withAnswers);
  }

  // 打印的答案卷只能覆盖失分题（结果接口只给失分题），先提醒一句，免得学生以为漏了题。
  const confirmPrintAnswers = () => setConfirmingAnswers(true);

  async function restart() {
    setBusy(true);
    setError(undefined);
    try {
      const next = await createExam({
        kind: exam.kind,
        subject: exam.subject as Subject,
        paper_id: exam.paper_ids[0],
      });
      onRestart(next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "没能再组一份卷");
    } finally {
      setBusy(false);
    }
  }

  const answers = useMemo(() => new Map(detail.answers.map((answer) => [answer.question_id, answer])), [detail.answers]);
  const behaviors = useMemo(
    () => new Map<string, QuestionBehavior>((result?.behaviors ?? []).map((item) => [item.question_id, item.behavior])),
    [result?.behaviors],
  );

  if (error && !result) {
    return (
      <section className="exam-overlay exam-result exam-session" role="dialog" aria-modal="true" aria-label="考试成绩">
        <Alert type="warning" showIcon title={error} />
        <div className="exam-session-actions">
          <Button
            type="primary"
            loading={reloading}
            onClick={() => {
              setReloading(true);
              void load().finally(() => setReloading(false));
            }}
          >
            重试
          </Button>
          <Button onClick={onExit}>返回</Button>
        </div>
      </section>
    );
  }
  if (!result) {
    return (
      <section className="exam-overlay exam-result" role="dialog" aria-modal="true" aria-label="考试成绩">
        <LoadingBlock label="正在取成绩" className="learning-loading" />
      </section>
    );
  }

  const active: ResultTab = RESULT_TABS[tab];
  const blueprintNote = blueprintSummary(exam.blueprint, exam.subject);

  return (
    <section className="exam-overlay exam-result" role="dialog" aria-modal="true" aria-label="考试成绩">
      <header className="exam-result-top">
        <Button type="text" className="exam-result-nav" icon={<LeftOutlined />} onClick={onExit}>
          返回
        </Button>
        <div className="exam-result-heading">
          <strong className="exam-result-title">{exam.title}</strong>
          <span className="exam-meta">
            {examKindLabel(exam.kind)} · {subjectLabel(exam.subject)}
            {exam.late && <Tag color="warning">超时交卷</Tag>}
          </span>
        </div>
        <Button
          type="text"
          className="exam-result-nav is-end"
          icon={<EllipsisOutlined />}
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(true)}
        >
          更多
        </Button>
      </header>

      <nav className="exam-result-tabs" aria-label="成绩分页">
        <Segmented
          block
          size="large"
          value={active}
          onChange={(value) => selectTab(RESULT_TABS.indexOf(value as ResultTab))}
          options={[
            { value: "overview", label: "总览" },
            { value: "analysis", label: "分析" },
            {
              value: "mistakes",
              label: (
                <span>
                  失分题
                  {result.mistakes.length > 0 && <span className="exam-result-badge">{result.mistakes.length}</span>}
                </span>
              ),
            },
            { value: "observation", label: "观察" },
          ]}
        />
      </nav>

      {(notice || error) && (
        <div className="exam-result-alerts">
          {notice && <Alert type="info" showIcon title={notice} />}
          {error && <Alert type="warning" showIcon title={error} />}
        </div>
      )}

      <div
        ref={scroller}
        className="exam-result-scroll"
        onScroll={(event) => {
          scrolls.current[tab] = event.currentTarget.scrollTop;
        }}
      >
        <div key={active} className="exam-result-page" data-tab={active}>
          {active === "overview" && (
            <ResultOverview
              result={result}
              grading={grading}
              restarting={busy}
              blueprintNote={blueprintNote}
              onGradeRest={() => void gradeRest()}
              onRestart={() => void restart()}
              onJump={(next) => selectTab(RESULT_TABS.indexOf(next))}
            />
          )}
          {active === "analysis" && <ResultAnalysis result={result} subject={exam.subject} />}
          {active === "mistakes" && (
            <ResultMistakes title={exam.title} mistakes={result.mistakes} answers={answers} onAsk={onAsk} />
          )}
          {active === "observation" && (
            <ResultObservation
              observation={observation}
              observing={observing}
              error={observeError}
              timing={result.timing}
              behaviors={behaviors}
              onAnalyze={(regenerate) => void analyze(regenerate)}
            />
          )}
        </div>
      </div>

      {menuOpen && (
        <ResultMenu
          busy={busy}
          note={`${blueprintNote} 打印的「答案与解析」只包含本场失分的题；整卷答案请用「导出 Word（含答案）」。`}
          onPrintPaper={() => startPrinting("paper")}
          onPrintAnswers={confirmPrintAnswers}
          onDownload={(withAnswers) => void download(withAnswers)}
          onRestart={() => void restart()}
          onDelete={() =>
            void deleteExam(exam.id).then(
              onExit,
              (failure) => setError(failure instanceof Error ? failure.message : "这场考试没能删掉"),
            )
          }
          onClose={() => setMenuOpen(false)}
        />
      )}

      {printing && (
        <ExamPrint
          detail={detail}
          result={result}
          withAnswers={printing === "answers"}
          onStarted={() => message.destroy(PRINT_TOAST)}
          onUnsupported={printUnsupported}
          onDone={() => {
            message.destroy(PRINT_TOAST);
            setPrinting(undefined);
          }}
        />
      )}

      <Modal
        open={confirmingAnswers}
        title="打印答案与解析"
        okText="继续打印"
        cancelText="取消"
        zIndex={1200}
        onOk={() => {
          setConfirmingAnswers(false);
          startPrinting("answers");
        }}
        onCancel={() => setConfirmingAnswers(false)}
      >
        <p>打印的答案解析只包含本场失分的题；要看整卷答案请用「导出 Word（含答案）」。继续打印？</p>
      </Modal>
    </section>
  );
}
