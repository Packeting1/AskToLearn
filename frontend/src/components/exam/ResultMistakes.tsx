import { CheckCircleFilled, CloseCircleFilled, DownOutlined } from "@ant-design/icons";
import { Button, Empty, Tag } from "antd";
import { useId, useState } from "react";

import type { ExamAnswer, ExamMistake } from "../../lib/bankExam";
import { mistakeAnswerLabel } from "../../lib/bankExam";
import { mistakeDiscussionPrompt, stemPreview, yourAnswer } from "../../lib/examResult";
import { BankMarkdown, QuestionImages } from "../BankParts";
import { Fold } from "./ResultParts";

const LETTERS = "ABCDEFGH";

/** 失分题里的选项：只读，标出正确答案和学生的选择，方便直接对照。 */
function MistakeOptions({ mistake }: { mistake: ExamMistake }) {
  if (mistake.options.length === 0) return null;
  const chosen = mistake.choice === null ? [] : Array.isArray(mistake.choice) ? mistake.choice : [mistake.choice];
  const correct = mistake.answer.choices ?? [];
  return (
    <ul className="bank-options is-review" aria-label="选项">
      {mistake.options.map((option, index) => {
        const right = correct.includes(index);
        const wrong = chosen.includes(index) && !right;
        const classes = ["bank-option", chosen.includes(index) ? "is-picked" : "", right ? "is-correct" : "", wrong ? "is-wrong" : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <li key={index} className={classes}>
            <span className="bank-letter">{LETTERS[index] ?? index + 1}</span>
            <span className="bank-option-text">
              <BankMarkdown text={option} />
            </span>
            {right && <CheckCircleFilled aria-label="正确答案" />}
            {wrong && <CloseCircleFilled aria-label="你选的，不对" />}
          </li>
        );
      })}
    </ul>
  );
}

interface ResultMistakesProps {
  title: string;
  mistakes: ExamMistake[];
  answers: Map<string, ExamAnswer>;
  /** 没有接上「问 AI」的入口时不显示按钮。 */
  onAsk?: (text: string) => void;
}

/** 失分题：每题一张卡片，默认折叠，点开才渲染题干和解析。 */
export function ResultMistakes({ title, mistakes, answers, onAsk }: ResultMistakesProps) {
  if (mistakes.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有失分题" />;
  }
  return (
    <>
      <p className="exam-result-hint">共 {mistakes.length} 道失分题，点开看你的作答、正确答案和解析。</p>
      <ol className="exam-result-mistakes">
        {mistakes.map((mistake) => (
          <MistakeCard
            key={mistake.question_id}
            title={title}
            mistake={mistake}
            mine={yourAnswer(mistake.question_id, answers)}
            onAsk={onAsk}
          />
        ))}
      </ol>
      {mistakes.some((mistake) => mistake.images.length > 0) && (
        <p className="bank-note">题图单独取不到时下面的解析仍然有效。</p>
      )}
    </>
  );
}

function MistakeCard({
  title,
  mistake,
  mine,
  onAsk,
}: {
  title: string;
  mistake: ExamMistake;
  mine: string;
  onAsk?: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const preview = stemPreview(mistake.stem);
  return (
    <li className="exam-result-card exam-result-mistake">
      <button
        type="button"
        className="exam-result-mistake-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="exam-result-mistake-main">
          <span className="exam-result-mistake-meta">
            <span className="bank-item-title">第 {mistake.number} 题</span>
            <span className="bank-score">
              {mistake.score} / {mistake.max_score} 分
            </span>
            <Tag>{mistake.topic}</Tag>
          </span>
          {preview !== "" && <span className="exam-result-mistake-preview">{preview}</span>}
        </span>
        <DownOutlined className="exam-result-mistake-chevron" aria-hidden="true" />
      </button>
      <Fold open={open} id={bodyId} lazy>
        <div className="exam-result-mistake-body">
          <div className="bank-stem">
            <BankMarkdown text={mistake.stem} />
          </div>
          <QuestionImages question={mistake} />
          <MistakeOptions mistake={mistake} />
          <ul className="mistake-answers">
            <li className="mistake-wrong">你的作答：{mine}</li>
            <li className="mistake-right">正确答案：{mistakeAnswerLabel(mistake)}</li>
          </ul>
          {mistake.explanation && <BankMarkdown text={mistake.explanation} />}
          {mistake.solution && (
            <div className="bank-reference">
              <span className="bank-label">解答</span>
              <BankMarkdown text={mistake.solution} />
            </div>
          )}
          {onAsk && (
            <Button className="exam-result-ask" onClick={() => onAsk(mistakeDiscussionPrompt(title, mistake, mine))}>
              问 AI
            </Button>
          )}
        </div>
      </Fold>
    </li>
  );
}
