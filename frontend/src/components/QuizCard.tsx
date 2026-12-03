import { CheckCircleFilled, CloseCircleFilled, LoadingOutlined } from "@ant-design/icons";
import { Button, Space, Tag } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";

import { useOptionColumns } from "../hooks/useOptionColumns";
import { useStuck } from "../hooks/useStuck";
import { useTeacherOptional } from "../hooks/useTeacher";
import { fetchAssist } from "../lib/api";
import { type QuizOutput, parseQuiz, parseQuizOutput } from "../lib/clientTools";
import type { ToolCall } from "../lib/messages";
import { teachBackPrompt, variantPrompt, wrongAnalysisPrompt } from "../lib/teaching";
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
  /** 把「为什么错 / 变式 / 我讲讲」整理好的话交给上层去提问；不传就不显示这些按钮。 */
  onAsk?: (text: string) => void;
}

const LETTERS = "ABCDE";

/** 出题工具（ask_question）的卡片：点选后立刻本地揭晓对错和解析，同时把作答交回后端。 */
export function QuizCard({ tool, timed, onAnswer, onAsk }: QuizCardProps) {
  const [local, setLocal] = useState<QuizOutput>();
  const shownAt = useRef<number>(undefined);
  /** 连点两个选项时 result 还没从本地状态回来，第二次也会再交一次作答。 */
  const answered = useRef(false);
  /** 同一张卡片的同一颗教学按钮只发一次，避免连点重复发问。 */
  const asked = useRef(new Set<string>());
  const open = tool.state === "input-available";
  useEffect(() => {
    if (open) shownAt.current ??= performance.now();
  }, [open]);

  // 入参不变时保持同一个对象：老师信号的 effect 才能稳定，不会每次渲染重发。
  const quiz = useMemo(() => parseQuiz(tool.input), [tool.input]);
  // 短选项并排、长选项一行一个；只按能整除的列数排，避免末行只剩一个选项。
  const {
    ref: optionsRef,
    columns: optionColumns,
    style: optionStyle,
  } = useOptionColumns(quiz?.options ?? [], { extra: 50 });

  const finished = tool.state === "output-available";
  const result = parseQuizOutput(tool.output) ?? local ?? (finished ? { skipped: true as const } : undefined);
  const answerable = open && !result;
  const stuck = useStuck(answerable, 120_000);
  const teacher = useTeacherOptional();

  // 卡在同一道题两分钟：只给一次入口，预算和去重由 TeacherProvider 管。
  useEffect(() => {
    if (!stuck || !quiz || !teacher) return;
    teacher.consider({
      elapsedMs: 120_000,
      target: quiz.concept ?? quiz.question.slice(0, 40),
      question: quiz.question,
      options: quiz.options,
      concept: quiz.concept,
    });
  }, [stuck, quiz, teacher]);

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
    if (quiz && "choice" in output) {
      teacher?.recordAnswer({
        concept: quiz.concept,
        correct: output.choice === quiz.answer,
        question: quiz.question,
        options: quiz.options,
        target: quiz.concept ?? quiz.question.slice(0, 40),
      });
    }
  }

  /** `at` 是点击事件的时间戳，和 performance.now() 同一条时间线。 */
  function choose(choice: number, at: number) {
    const start = shownAt.current;
    const elapsed = timed && start !== undefined ? Math.round(at - start) : undefined;
    submit(elapsed === undefined ? { choice } : { choice, elapsed_ms: elapsed });
  }

  function ask(kind: "why" | "variant" | "teach", text: string) {
    if (!onAsk || asked.current.has(kind)) return;
    asked.current.add(kind);
    onAsk(text);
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
  const teaching = {
    stem: quiz.question,
    options: quiz.options,
    selected: picked,
    correct: quiz.answer,
    concept: quiz.concept,
  };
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
          {onAsk && (
            <Space size={4} wrap>
              {picked === quiz.answer ? (
                <Button type="text" size="small" onClick={() => ask("teach", teachBackPrompt(teaching))}>
                  我讲讲
                </Button>
              ) : (
                <>
                  <Button type="text" size="small" onClick={() => ask("why", wrongAnalysisPrompt(teaching))}>
                    为什么错
                  </Button>
                  <Button type="text" size="small" onClick={() => ask("variant", variantPrompt(teaching))}>
                    来一道变式
                  </Button>
                </>
              )}
            </Space>
          )}
        </div>
      )}
    </section>
  );
}
