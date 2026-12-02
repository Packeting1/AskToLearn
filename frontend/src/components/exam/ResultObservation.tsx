import { ReloadOutlined } from "@ant-design/icons";
import { Alert, Button } from "antd";

import type { ExamObservation, ExamTiming, TimeItem } from "../../lib/bankExam";
import { formatSpent } from "../../lib/bankExam";
import type { QuestionBehavior } from "../../lib/examBehavior";
import { behaviorLine, paragraphs, slowestFirst } from "../../lib/examResult";
import { Loading } from "../Loading";
import { FoldedList, Meter } from "./ResultParts";

interface ResultObservationProps {
  observation: ExamObservation | null | undefined;
  observing: boolean;
  error?: string;
  timing: ExamTiming;
  behaviors: Map<string, QuestionBehavior>;
  onAnalyze: (regenerate: boolean) => void;
}

/** 观察：AI 写的作答过程观察在上，每题用时与行为数据在下。 */
export function ResultObservation({
  observation,
  observing,
  error,
  timing,
  behaviors,
  onAnalyze,
}: ResultObservationProps) {
  const items = slowestFirst(timing.items);
  const longest = Math.max(1, ...items.map((item) => item.elapsed_ms ?? 0));
  return (
    <>
      <section className="exam-result-card exam-result-observation" aria-busy={observing}>
        <div className="exam-result-card-head">
          <h4 className="exam-result-card-title">AI 对你作答过程的观察</h4>
          {observation && observing && <Pending />}
          {observation && !observing && (
            <Button type="text" size="small" icon={<ReloadOutlined />} onClick={() => onAnalyze(true)}>
              重新分析
            </Button>
          )}
        </div>
        {error && (
          <Alert
            type="warning"
            showIcon
            title={error}
            action={
              <Button size="small" onClick={() => onAnalyze(observation != null)}>
                重试
              </Button>
            }
          />
        )}
        {observation ? (
          <>
            <div className="exam-result-prose">
              {paragraphs(observation.text).map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
            <p className="bank-note">依据每题停留、开始作答的时间、改答过程、失分点和草稿画板，不评价性格。</p>
          </>
        ) : (
          <div className="exam-result-empty">
            {observing ? (
              <Pending />
            ) : (
              <>
                <p>看看你这次的作答节奏和习惯：哪几题犹豫、改过几次、草稿怎么用、失分集中在哪里。</p>
                <Button type="primary" onClick={() => onAnalyze(false)}>
                  分析我的作答
                </Button>
              </>
            )}
          </div>
        )}
      </section>

      <section className="exam-result-card">
        <h4 className="exam-result-card-title">每题用时</h4>
        <p className="exam-result-hint">用时从长到短；下面一行是这题的作答过程。</p>
        <FoldedList
          items={items}
          className="exam-result-meters"
          limit={8}
          itemKey={(item) => item.question_id}
          render={(item) => (
            <Meter
              label={`第 ${item.number} 题`}
              value={formatSpent(item.elapsed_ms)}
              ratio={timeRatio(item, longest)}
              note={behaviorLine(behaviors.get(item.question_id))}
            />
          )}
        />
      </section>
    </>
  );
}

function timeRatio(item: TimeItem, longest: number): number {
  return item.elapsed_ms ? item.elapsed_ms / longest : 0;
}

function Pending() {
  return (
    <span className="exam-result-pending-inline" role="status">
      <Loading size={14} />
      正在分析…
    </span>
  );
}
