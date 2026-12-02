import { Button } from "antd";
import { useEffect } from "react";
import { createPortal } from "react-dom";

import { type BankQuestion } from "../../lib/bank";
import {
  type ExamDetail,
  type ExamResult,
  answerLabel,
  mistakeAnswerLabel,
} from "../../lib/bankExam";
import { BankMarkdown, QuestionImages } from "../BankParts";

interface ExamPrintProps {
  detail: ExamDetail;
  /** 有成绩时才可能带上答案与解析。 */
  result?: ExamResult;
  /** 是否打印答案与解析（交卷后才有）。 */
  withAnswers: boolean;
  onDone: () => void;
}

const LETTERS = "ABCDEFGH";

function PrintQuestion({ question }: { question: BankQuestion }) {
  return (
    <article className="exam-print-question">
      <div className="exam-print-stem">
        <strong>{question.number}.</strong> <BankMarkdown text={question.stem} />
      </div>
      <QuestionImages question={question} />
      {question.options.length > 0 && (
        <ol className="exam-print-options">
          {question.options.map((option, index) => (
            <li key={index}>
              {LETTERS[index]}. <BankMarkdown text={option} />
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

/**
 * 打印视图：试卷 + 我的作答 + （交卷后）失分题的答案解析。
 * 接口不返回整卷答案，所以答案卷只覆盖成绩页给的失分题；整卷答案用导出 Word。
 */
export function ExamPrint({ detail, result, withAnswers, onDone }: ExamPrintProps) {
  const answers = new Map(detail.answers.map((answer) => [answer.question_id, answer]));

  useEffect(() => {
    // 等公式和图片渲染出来再调打印对话框。
    const timer = setTimeout(() => window.print(), 800);
    window.addEventListener("afterprint", onDone);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", onDone);
    };
  }, [onDone]);

  return createPortal(
    <section className="exam-print" aria-label="打印视图">
      <div className="exam-print-toolbar">
        <span>打印预览：用系统的「打印 → 存储为 PDF」得到 PDF</span>
        <Button size="small" onClick={() => window.print()}>
          打印
        </Button>
        <Button size="small" onClick={onDone}>
          关闭
        </Button>
      </div>

      <h1 className="exam-print-title">{detail.exam.title}</h1>
      <p className="exam-print-meta">
        满分 {detail.exam.total_score} 分 · {detail.exam.duration_min} 分钟 · 共 {detail.exam.questions} 题
      </p>

      {detail.sections.map((section) => (
        <section key={section.id} className="exam-print-section">
          {section.title && <h2>{section.title}</h2>}
          {section.instructions && <p className="exam-print-note">{section.instructions}</p>}
          {section.material && (
            <div className="exam-print-material">
              <BankMarkdown text={section.material} blanks />
            </div>
          )}
          {section.questions
            .filter((question) => !question.retired)
            .map((question) => (
              <PrintQuestion key={question.id} question={question} />
            ))}
        </section>
      ))}

      <section className="exam-print-section exam-print-sheet">
        <h2>答题卡（我的作答）</h2>
        <table>
          <thead>
            <tr>
              <th>题号</th>
              <th>作答</th>
            </tr>
          </thead>
          <tbody>
            {detail.sections.flatMap((section) =>
              section.questions
                .filter((question) => !question.retired)
                .map((question) => (
                  <tr key={question.id}>
                    <td>{question.number}</td>
                    <td>{answerLabel(answers.get(question.id))}</td>
                  </tr>
                )),
            )}
          </tbody>
        </table>
      </section>

      {withAnswers && result && (
        <section className="exam-print-section exam-print-answers">
          <h2>答案与解析</h2>
          {result.mistakes.length === 0 ? (
            <p>没有失分题。</p>
          ) : (
            result.mistakes.map((mistake) => (
              <article key={mistake.question_id} className="exam-print-question">
                <p>
                  <strong>第 {mistake.number} 题</strong>（得 {mistake.score} / {mistake.max_score} 分）
                </p>
                <div className="exam-print-stem">
                  <BankMarkdown text={mistake.stem} />
                </div>
                {mistake.images.length > 0 && (
                  <div className="exam-print-images">
                    <QuestionImages question={mistake} />
                  </div>
                )}
                <p>正确答案：{mistakeAnswerLabel(mistake)}</p>
                {mistake.explanation && <BankMarkdown text={mistake.explanation} />}
                {mistake.solution && (
                  <div>
                    <strong>解答：</strong>
                    <BankMarkdown text={mistake.solution} />
                  </div>
                )}
              </article>
            ))
          )}
          <p className="exam-print-note">
            这里只有成绩页给出的失分题；要整卷答案请用「导出 Word」的答案卷。
          </p>
        </section>
      )}
    </section>,
    document.body,
  );
}
