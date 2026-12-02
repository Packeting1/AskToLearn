import { RightOutlined } from "@ant-design/icons";
import { Button, Progress } from "antd";

import { type ExamResult, formatSpent } from "../../lib/bankExam";
import { type ResultTab, byLoss, lostOf, slowestFirst } from "../../lib/examResult";

interface ResultOverviewProps {
  result: ExamResult;
  grading?: { done: number; total: number };
  restarting: boolean;
  blueprintNote: string;
  onGradeRest: () => void;
  onRestart: () => void;
  onJump: (tab: ResultTab) => void;
}

/** 总览：总分、分项、用时，再给两三条最该看的结论；没批完时「继续批改」在最上面。 */
export function ResultOverview({
  result,
  grading,
  restarting,
  blueprintNote,
  onGradeRest,
  onRestart,
  onJump,
}: ResultOverviewProps) {
  const percent = result.total_score > 0 ? Math.round((result.score / result.total_score) * 100) : 0;
  const worst = byLoss(result.by_topic).find((item) => lostOf(item) > 0);
  const slowest = slowestFirst(result.timing.items).find((item) => item.elapsed_ms !== null);

  return (
    <>
      {result.pending.length > 0 && (
        <section className="exam-result-card exam-result-pending" aria-label="待批改">
          <p className="exam-result-pending-text">
            还有 {result.pending.length} 道主观题没批完（未批的按 0 分算）。
          </p>
          <Button type="primary" loading={grading !== undefined} onClick={onGradeRest}>
            继续批改
          </Button>
          {grading && (
            <div className="exam-result-grading" role="status" aria-live="polite">
              正在批改第 {Math.min(grading.done + 1, grading.total)} / {grading.total} 题
              <Progress percent={Math.round((grading.done / grading.total) * 100)} showInfo={false} />
            </div>
          )}
        </section>
      )}

      <section className="exam-result-card exam-result-hero" aria-label="总分">
        <div className="exam-result-score">
          <strong className="exam-result-total">{result.score}</strong>
          <span className="exam-result-total-max"> / {result.total_score} 分</span>
        </div>
        <p className="exam-result-rate">得分率 {percent}%</p>
        <dl className="exam-result-stats">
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
        {result.unscored.length > 0 && (
          <p className="bank-note">
            有 {result.unscored.length} 道选择题没有参考答案，不计分：
            {result.unscored.map((item) => `第 ${item.number} 题`).join("、")}
          </p>
        )}
      </section>

      {(worst || result.mistakes.length > 0 || slowest) && (
        <section className="exam-result-card exam-result-list-card" aria-label="要点">
          <ul className="exam-result-rows">
            {worst && (
              <InsightRow
                label="丢分最多的考点"
                title={worst.topic}
                value={`丢 ${lostOf(worst)} 分`}
                onOpen={() => onJump("analysis")}
              />
            )}
            {result.mistakes.length > 0 && (
              <InsightRow
                label="失分题"
                title="逐题看解析"
                value={`${result.mistakes.length} 道`}
                onOpen={() => onJump("mistakes")}
              />
            )}
            {slowest && (
              <InsightRow
                label="用时最久"
                title={`第 ${slowest.number} 题`}
                value={formatSpent(slowest.elapsed_ms)}
                onOpen={() => onJump("observation")}
              />
            )}
          </ul>
        </section>
      )}

      <div className="exam-result-foot">
        <Button block loading={restarting} onClick={onRestart}>
          再考一次
        </Button>
        <p className="bank-note">{blueprintNote}</p>
      </div>
    </>
  );
}

function InsightRow({
  label,
  title,
  value,
  onOpen,
}: {
  label: string;
  title: string;
  value: string;
  onOpen: () => void;
}) {
  return (
    <li>
      <button type="button" className="exam-result-row" onClick={onOpen}>
        <span className="exam-result-row-text">
          <span className="exam-result-row-label">{label}</span>
          <span className="exam-result-row-title">{title}</span>
        </span>
        <span className="exam-result-row-value">{value}</span>
        <RightOutlined className="exam-result-row-chevron" aria-hidden="true" />
      </button>
    </li>
  );
}
