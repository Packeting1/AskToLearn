import { CheckCircleFilled, CloseCircleFilled, LoadingOutlined } from "@ant-design/icons";
import { Button, Tag } from "antd";
import { useEffect, useRef, useState } from "react";

import { useOptionColumns } from "../hooks/useOptionColumns";
import { useStuck } from "../hooks/useStuck";
import { fetchAssist } from "../lib/api";
import { type QuizOutput, parseQuiz, parseQuizOutput } from "../lib/clientTools";
import type { ToolCall } from "../lib/messages";
import { HintPanel } from "./HintPanel";
import { Markdown } from "./Markdown";

interface QuizCardProps {
  tool: ToolCall;
  /**
   * 这道题是不是在这次会话里眼看着出现的。重开历史会话时已经摆在那里的题，
   * 学生什么时候才看到不得而知，作答耗时不可信，就不报 elapsed_ms。
   */
  timed: boolean;
  onAnswer: (output: QuizOutput) => void;
}

const LETTERS = "ABCDE";

/** 出题工具（ask_question）的卡片：点选后立刻本地揭晓对错和解析，同时把作答交回后端。 */
export function QuizCard({ tool, timed, onAnswer }: QuizCardProps) {
  const [local, setLocal] = useState<QuizOutput>();
  const shownAt = useRef<number>(undefined);
  /** 连点两个选项时 result 还没从本地状态回来，第二次也会再交一次作答。 */
  const answered = useRef(false);
  const open = tool.state === "input-available";
  useEffect(() => {
    if (open) shownAt.current ??= performance.now();
  }, [open]);

  const quiz = parseQuiz(tool.input);
  // 短选项并排、长选项一行一个；只按能整除的列数排，避免末行只剩一个选项。
  const {
    ref: optionsRef,
    columns: optionColumns,
    style: optionStyle,
  } = useOptionColumns(quiz?.options ?? [], { extra: 50 });

  const finished = tool.state === "output-available";
  const result = parseQuizOutput(tool.output) ?? local ?? (finished ? { skipped: true as const } : undefined);
  const answerable = open && !result;
  const stuck = useStuck(answerable, 90_000);

  if (tool.state === "input-streaming") {
    return (
      <p className="quiz-card quiz-status" role="status">
        <LoadingOutlined /> 出题中…
      </p>
    );
  }

  function submit(output: QuizOutput) {
    if (answered.current) return;
    answered.current = true;
    setLocal(output);
    onAnswer(output);
  }

  /** `at` 是点击事件的时间戳，和 performance.now() 同一条时间线。 */
  function choose(choice: number, at: number) {
    const start = shownAt.current;
    const elapsed = timed && start !== undefined ? Math.round(at - start) : undefined;
    submit(elapsed === undefined ? { choice } : { choice, elapsed_ms: elapsed });
  }

  const skip = answerable && (
    <Button type="text" size="small" onClick={() => submit({ skipped: true })}>
      跳过
    </Button>
  );

  if (!quiz) {
    return (
      <section className="quiz-card" aria-label="练习题">
        <p className="quiz-status">这道题出错了。</p>
        {skip}
      </section>
    );
  }

  const picked = result && "choice" in result ? result.choice : undefined;
  return (
    <section className="quiz-card" aria-label="练习题">
      <div className="quiz-question">
        <Markdown final>{quiz.question}</Markdown>
      </div>
      {result && "skipped" in result ? (
        <p className="quiz-status">已跳过</p>
      ) : (
        <div
          ref={optionsRef}
          className={`quiz-options${optionColumns > 1 ? " is-grid" : ""}`}
          style={optionStyle}
          role="group"
          aria-label="选项"
        >
          {quiz.options.map((option, index) => {
            const revealed = picked !== undefined;
            const correct = revealed && index === quiz.answer;
            const wrong = revealed && index === picked && index !== quiz.answer;
            return (
              <button
                key={index}
                type="button"
                className={`quiz-option${correct ? " is-correct" : ""}${wrong ? " is-wrong" : ""}`}
                disabled={!answerable}
                onClick={(event) => choose(index, event.timeStamp)}
              >
                <span className="quiz-letter">{LETTERS[index]}</span>
                <span className="quiz-text">
                  <Markdown final>{option}</Markdown>
                </span>
                {correct && <CheckCircleFilled aria-label="正确答案" />}
                {wrong && <CloseCircleFilled aria-label="你选的，不对" />}
              </button>
            );
          })}
        </div>
      )}
      {answerable && (
        <HintPanel
          stuck={stuck}
          request={(level) =>
            fetchAssist({
              trigger: "hint_request",
              level,
              question: quiz.question,
              options: quiz.options,
              concept: quiz.concept,
            })
          }
        />
      )}
      {skip}
      {picked !== undefined && (
        <div className="quiz-explanation" aria-live="polite">
          {quiz.concept && <Tag>{quiz.concept}</Tag>}
          {quiz.explanation && <Markdown final>{quiz.explanation}</Markdown>}
        </div>
      )}
    </section>
  );
}
