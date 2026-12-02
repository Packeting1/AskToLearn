import { DownloadOutlined, PrinterOutlined, ReloadOutlined } from "@ant-design/icons";
import { Alert, App as AntApp, Button, Empty, Modal, Popconfirm, Progress, Spin, Tag } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  type Exam,
  type ExamAnswer,
  type ExamDetail,
  type ExamResult as ExamResultData,
  blueprintSummary,
  chosenOf,
  createExam,
  deleteExam,
  downloadExamDocx,
  examKindLabel,
  fetchExamObservation,
  fetchExamResult,
  formatSpent,
  gradeExam,
  kindScoreLabel,
  mistakeAnswerLabel,
} from "../../lib/bankExam";
import { letters, subjectLabel, type Subject } from "../../lib/bank";
import { describeSave } from "../../lib/saveFile";
import { BankMarkdown, QuestionImages } from "../BankParts";
import { ExamPrint } from "./ExamPrint";

interface ExamResultProps {
  detail: ExamDetail;
  /** 交卷时带给学生的一句话（批改中断之类）。 */
  notice?: string;
  onExit: () => void;
  /** 「再考一次」新建的考试交给上层重新进考场。 */
  onRestart: (exam: Exam) => void;
  /** 在成绩页补批成功后，把交卷时那句「批改中断」的提示收掉。 */
  onGradingDone?: () => void;
}

const PRINT_TOAST = "exam-print";

/** 交卷之后：总分、分项、用时、与真题规律对照、错题与解析，以及打印和导出。 */
export function ExamResult({ detail, notice, onExit, onRestart, onGradingDone }: ExamResultProps) {
  const exam = detail.exam;
  const { message } = AntApp.useApp();
  const [result, setResult] = useState<ExamResultData>();
  const [error, setError] = useState<string>();
  const [grading, setGrading] = useState<{ done: number; total: number }>();
  const [printing, setPrinting] = useState<"paper" | "answers">();
  const [confirmingAnswers, setConfirmingAnswers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [observing, setObserving] = useState(false);
  const [observation, setObservation] = useState(exam.observation);
  const autoObserved = useRef(false);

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
      setError(undefined);
      try {
        const next = await fetchExamObservation(exam.id, regenerate);
        setObservation(next);
        setResult((current) =>
          current
            ? { ...current, observation: next, exam: { ...current.exam, observation: next } }
            : current,
        );
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "没能生成作答观察");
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

  if (error && !result) {
    return (
      <section className="exam-overlay exam-result" role="dialog" aria-modal="true" aria-label="考试成绩">
        <Alert type="warning" showIcon title={error} />
        <Button onClick={onExit}>返回</Button>
      </section>
    );
  }
  if (!result) {
    return (
      <section className="exam-overlay exam-result" role="dialog" aria-modal="true" aria-label="考试成绩">
        <Spin className="learning-loading" />
      </section>
    );
  }

  const percent = result.total_score > 0 ? Math.round((result.score / result.total_score) * 100) : 0;
  const longest = Math.max(1, ...result.timing.items.map((item) => item.elapsed_ms ?? 0));
  const answers = new Map(detail.answers.map((answer) => [answer.question_id, answer]));

  return (
    <section className="exam-overlay exam-result" role="dialog" aria-modal="true" aria-label="考试成绩">
      <header className="exam-top">
        <div className="exam-top-main">
          <strong className="exam-title">{exam.title}</strong>
          <span className="exam-meta">
            {examKindLabel(exam.kind)} · {subjectLabel(exam.subject)}
            {exam.late && <Tag color="warning">超时交卷</Tag>}
          </span>
        </div>
        <div className="exam-top-actions">
          <Button onClick={onExit}>返回</Button>
        </div>
      </header>

      <div className="exam-result-body">
        {notice && <Alert type="info" showIcon title={notice} />}
        {error && <Alert type="warning" showIcon title={error} />}

        <section className="exam-scorecard" aria-label="总分">
          <div>
            <strong className="exam-total">{result.score}</strong>
            <span className="grade-score-max"> / {result.total_score} 分</span>
            <p className="bank-note">得分率 {percent}%</p>
          </div>
          <dl className="exam-split">
            <div>
              <dt>选择题</dt>
              <dd>
                {result.choice_score} / {result.choice_max}
              </dd>
            </div>
            <div>
              <dt>主观题</dt>
              <dd>
                {result.text_score} / {result.text_max}
              </dd>
            </div>
            <div>
              <dt>总用时</dt>
              <dd>{formatSpent(result.timing.total_ms)}</dd>
            </div>
            <div>
              <dt>平均每题</dt>
              <dd>{formatSpent(result.timing.average_ms)}</dd>
            </div>
          </dl>
          {result.pending.length > 0 && (
            <div className="exam-pending">
              <span>还有 {result.pending.length} 道主观题没批完（未批的按 0 分算）。</span>
              <Button size="small" loading={grading !== undefined} onClick={() => void gradeRest()}>
                继续批改
              </Button>
            </div>
          )}
          {grading && (
            <div className="exam-grade-progress" role="status" aria-live="polite">
              正在批改第 {Math.min(grading.done + 1, grading.total)} / {grading.total} 题
              <Progress percent={Math.round((grading.done / grading.total) * 100)} showInfo={false} />
            </div>
          )}
          {result.unscored.length > 0 && (
            <p className="bank-note">
              有 {result.unscored.length} 道选择题没有参考答案，不计分：
              {result.unscored.map((item) => `第 ${item.number} 题`).join("、")}
            </p>
          )}
        </section>

        <section className="exam-result-block exam-observation">
          <div className="bank-item-head">
            <h4>AI 对你作答过程的观察</h4>
            <Button size="small" loading={observing} onClick={() => void analyze(observation !== null)}>
              {observation ? "重新分析" : "分析我的作答"}
            </Button>
          </div>
          {observation ? (
            <>
              <p className="exam-observation-text">{observation.text}</p>
              <p className="bank-note">
                依据每题停留、开始作答的时间、改答过程、失分点和草稿画板，不评价性格。
              </p>
            </>
          ) : observing ? (
            <p className="bank-note">正在根据你的作答过程写观察…</p>
          ) : (
            <p className="bank-note">
              交卷后可以让 AI 根据你的作答过程写一段观察：哪几题犹豫、改过几次、草稿怎么用、失分集中在哪里。
            </p>
          )}
        </section>

        <section className="exam-result-block">
          <h4>分题型</h4>
          <div className="exam-bars">
            {result.by_kind.map((item) => (
              <div key={item.kind} className="bank-bar">
                <span className="bank-bar-label">{kindScoreLabel(exam.subject, item.kind)}</span>
                <span className="bank-bar-track">
                  <span
                    className="bank-bar-fill"
                    style={{ width: `${item.max > 0 ? Math.round((item.score / item.max) * 100) : 0}%` }}
                  />
                </span>
                <span className="bank-bar-value">
                  {item.score} / {item.max}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="exam-result-block">
          <h4>分考点</h4>
          <div className="exam-bars">
            {result.by_topic.map((item) => (
              <div key={item.topic} className="bank-bar">
                <span className="bank-bar-label">{item.topic}</span>
                <span className="bank-bar-track">
                  <span
                    className="bank-bar-fill"
                    style={{ width: `${item.max > 0 ? Math.round((item.score / item.max) * 100) : 0}%` }}
                  />
                </span>
                <span className="bank-bar-value">
                  {item.score} / {item.max} · {item.questions} 题
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="exam-result-block">
          <h4>和近十年真题的考点分布对照</h4>
          <table className="exam-table">
            <thead>
              <tr>
                <th>考点</th>
                <th>本次题数</th>
                <th>本次占比</th>
                <th>真题占比</th>
                <th>丢分</th>
              </tr>
            </thead>
            <tbody>
              {result.compare.map((item) => (
                <tr key={item.topic}>
                  <td>{item.topic}</td>
                  <td>{item.exam_questions}</td>
                  <td>{Math.round(item.exam_share * 100)}%</td>
                  <td>{Math.round(item.history_share * 100)}%</td>
                  <td>{item.lost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="exam-result-block">
          <h4>每题用时</h4>
          <div className="exam-bars">
            {result.timing.items.map((item) => (
              <div key={item.question_id} className="bank-bar">
                <span className="bank-bar-label">第 {item.number} 题</span>
                <span className="bank-bar-track">
                  <span
                    className="bank-bar-fill"
                    style={{ width: `${item.elapsed_ms ? Math.round((item.elapsed_ms / longest) * 100) : 0}%` }}
                  />
                </span>
                <span className="bank-bar-value">{formatSpent(item.elapsed_ms)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="exam-result-block">
          <h4>错题与解析（{result.mistakes.length}）</h4>
          {result.mistakes.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有失分题" />
          ) : (
            <ol className="exam-mistakes">
              {result.mistakes.map((mistake) => (
                <li key={mistake.question_id} className="exam-mistake">
                  <div className="bank-item-head">
                    <span className="bank-item-title">第 {mistake.number} 题</span>
                    <span className="bank-score">
                      {mistake.score} / {mistake.max_score} 分
                    </span>
                    <Tag>{mistake.topic}</Tag>
                  </div>
                  <div className="bank-stem">
                    <BankMarkdown text={mistake.stem} />
                  </div>
                  <QuestionImages question={mistake} />
                  <ul className="mistake-answers">
                    <li className="mistake-wrong">
                      你的作答：{yourAnswer(mistake.question_id, answers)}
                    </li>
                    <li className="mistake-right">正确答案：{mistakeAnswerLabel(mistake)}</li>
                  </ul>
                  {mistake.explanation && <BankMarkdown text={mistake.explanation} />}
                  {mistake.solution && (
                    <div className="bank-reference">
                      <span className="bank-label">解答</span>
                      <BankMarkdown text={mistake.solution} />
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
          {result.mistakes.some((mistake) => mistake.images.length > 0) && (
            <p className="bank-note">题图单独取不到时下面的解析仍然有效。</p>
          )}
        </section>

        <section className="exam-result-block exam-export">
          <h4>导出与重考</h4>
          <p className="bank-note">{blueprintSummary(exam.blueprint, exam.subject)}</p>
          <div className="bank-tools">
            <Button icon={<PrinterOutlined />} onClick={() => startPrinting("paper")}>
              打印试卷
            </Button>
            <Button icon={<PrinterOutlined />} onClick={confirmPrintAnswers}>
              打印答案与解析
            </Button>
            <Button icon={<DownloadOutlined />} loading={busy} onClick={() => void download(false)}>
              导出 Word（试卷）
            </Button>
            <Button icon={<DownloadOutlined />} loading={busy} onClick={() => void download(true)}>
              导出 Word（含答案）
            </Button>
            <Button icon={<ReloadOutlined />} loading={busy} onClick={() => void restart()}>
              再考一次
            </Button>
            <Popconfirm
              title="删除这场考试？"
              description="试卷、作答和成绩都会删掉。"
              okText="删除"
              cancelText="取消"
              onConfirm={() => void deleteExam(exam.id).then(onExit)}
            >
              <Button danger>删除</Button>
            </Popconfirm>
          </div>
          <p className="bank-note">
            打印的「答案与解析」只包含本场失分的题；整卷答案请用「导出 Word（含答案）」。
          </p>
        </section>
      </div>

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

function yourAnswer(questionId: string, answers: Map<string, ExamAnswer>): string {
  const answer = answers.get(questionId);
  if (!answer) return "未答";
  const choices = chosenOf(answer);
  if (choices.length > 0) return letters(choices);
  const text = (answer.text ?? "").trim();
  if (text !== "") return text;
  return answer.image_path ? "图片作答" : "未答";
}
