import { CheckCircleFilled, CloseCircleFilled, WarningOutlined } from "@ant-design/icons";
import { Tag } from "antd";
import { useState } from "react";

import {
  type GradeComment,
  type GradeResult,
  GRADE_ERROR_LABEL,
  VERDICT_LABEL,
  annotationBoxes,
  plainComments,
  referenceText,
  scorePercent,
  type GradeStep,
} from "../../lib/bankGrade";
import { useBankAsset } from "../../hooks/useBankAssets";
import { Markdown } from "../Markdown";

const VERDICT_COLOR: Record<GradeStep["verdict"], string> = {
  hit: "success",
  partial: "warning",
  miss: "error",
};

/** 学生答案图片上叠加批注框：点框展开这一处的话。 */
function AnnotatedAnswer({ path, comments }: { path: string; comments: GradeComment[] }) {
  const url = useBankAsset(path);
  const [open, setOpen] = useState<number>();
  const boxes = annotationBoxes(comments);
  if (url === undefined) return <p className="grade-note">答案图片加载中…</p>;
  if (url === null) return <p className="grade-note">答案图片没能加载。</p>;
  return (
    <figure className="grade-answer-image" data-no-swipe>
      <img src={url} alt="我的答案" />
      {boxes.map((box, index) => (
        <button
          key={index}
          type="button"
          className={`grade-box${open === index ? " is-open" : ""}`}
          style={{
            left: `${box.left * 100}%`,
            top: `${box.top * 100}%`,
            width: `${box.width * 100}%`,
            height: `${box.height * 100}%`,
          }}
          aria-label={`批注：${box.text}`}
          aria-pressed={open === index}
          onClick={() => setOpen(open === index ? undefined : index)}
        >
          <span className="grade-box-text">{box.text}</span>
        </button>
      ))}
    </figure>
  );
}

/** 批改结果：总分、采分点得分表、第一处错因、总结、批注和参考答案。 */
export function GradeReport({ result }: { result: GradeResult }) {
  const notes = plainComments(result.comments);
  const reference = referenceText(result);
  return (
    <section className="grade-report" aria-label="AI 批改结果">
      <header className="grade-head">
        <strong className="grade-score">
          {result.score}
          <span className="grade-score-max"> / {result.max_score} 分</span>
        </strong>
        <span className="grade-percent">得分率 {scorePercent(result.score, result.max_score)}%</span>
        {result.concept && <Tag className="bank-concept">{result.concept}</Tag>}
      </header>
      {result.evidence === "after_explanation" && (
        <p className="grade-note">看了解析后的作答，不计入掌握度。</p>
      )}

      <ol className="grade-steps" aria-label="采分点">
        {result.steps.map((step, index) => (
          <li key={index} className={`grade-step is-${step.verdict}`}>
            <div className="grade-step-head">
              <span className="grade-step-title">{step.title}</span>
              <span className="grade-step-score">
                {step.score} / {step.max}
              </span>
              <Tag color={VERDICT_COLOR[step.verdict]}>{VERDICT_LABEL[step.verdict]}</Tag>
            </div>
            {step.comment && <p className="grade-step-comment">{step.comment}</p>}
          </li>
        ))}
      </ol>

      {result.errors.length > 0 && (
        <div className="grade-errors">
          <span className="bank-label">第一处错误</span>
          {result.errors.map((error, index) => (
            <p key={index} className={index === 0 ? "grade-error is-first" : "grade-error"}>
              <Tag color={index === 0 ? "error" : "default"}>{GRADE_ERROR_LABEL[error.type]}</Tag>
              {error.evidence}
            </p>
          ))}
        </div>
      )}

      {result.summary && (
        <div className="grade-summary">
          <span className="bank-label">批改总结</span>
          <Markdown final>{result.summary}</Markdown>
        </div>
      )}

      {result.image_path && <AnnotatedAnswer path={result.image_path} comments={result.comments} />}
      {notes.length > 0 && (
        <ul className="grade-comments">
          {notes.map((comment, index) => (
            <li key={index}>
              <WarningOutlined /> {comment.text}
            </li>
          ))}
        </ul>
      )}

      {reference && (
        <div className="bank-reference">
          <span className="bank-label">参考答案</span>
          <Markdown final>{reference}</Markdown>
        </div>
      )}
      {result.explanation && (
        <div className="grade-explanation">
          <Markdown final>{result.explanation}</Markdown>
        </div>
      )}
      {result.solution && (
        <div className="bank-reference">
          <span className="bank-label">解答</span>
          <Markdown final>{result.solution}</Markdown>
        </div>
      )}
      {result.correct ? (
        <p className="grade-verdict is-pass">
          <CheckCircleFilled /> 这次过了
        </p>
      ) : (
        <p className="grade-verdict is-fail">
          <CloseCircleFilled /> 还没过，按采分点补一补
        </p>
      )}
    </section>
  );
}
