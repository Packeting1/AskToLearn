import { Button } from "antd";
import { useEffect, useRef, useState } from "react";

import { useStuck } from "../hooks/useStuck";
import { useTeacherOptional } from "../hooks/useTeacher";
import { fetchAssist } from "../lib/api";
import {
  type Attempt,
  type BankQuestion,
  type BankSection,
  fetchQuestion,
  isChoice,
  isMultiple,
  questionTitle,
  submitAttempt,
  suggestedMinutes,
} from "../lib/bank";
import { type BankAnswer, parseBankAnswer, parseBankAsk } from "../lib/clientTools";
import type { ToolCall } from "../lib/messages";
import { teachBackPrompt, variantPrompt, wrongAnalysisPrompt } from "../lib/teaching";
import { AnswerReview, BankMarkdown, ChoiceOptions, MaterialBlock, QuestionImages, VerifyTag } from "./BankParts";
import { HintPanel } from "./HintPanel";
import { LoadingInline } from "./Loading";

interface BankCardProps {
  tool: ToolCall;
  /** 是不是在这次会话里眼看着出现的；重开历史会话时已经摆着的题，耗时不可信。 */
  timed: boolean;
  onAnswer: (output: BankAnswer) => void;
  /** 把「为什么错 / 变式 / 我讲讲」整理好的话交给上层去提问；不传就不显示这些按钮。 */
  onAsk?: (text: string) => void;
}

/** AI 从题库里挑真题（ask_bank_question）：取题、作答、揭晓，再把作答交回后端记账。 */
export function BankCard({ tool, timed, onAnswer, onAsk }: BankCardProps) {
  const questionId = parseBankAsk(tool.input)?.questionId;
  const [loaded, setLoaded] = useState<{ question: BankQuestion; section: BankSection }>();
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const [result, setResult] = useState<Attempt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [skipped, setSkipped] = useState(false);
  const shownAt = useRef<number>(undefined);
  const restored = useRef(false);
  // state 更新是异步的，同一帧里的第二下点击读到的 busy 还是 false。
  const inFlight = useRef(false);
  const skipLock = useRef(false);
  /** 同一张卡片的同一颗教学按钮只发一次，避免连点重复发问。 */
  const asked = useRef(new Set<string>());
  const open = tool.state === "input-available";
  const saved = parseBankAnswer(tool.output);
  const askable = open && loaded !== undefined && !result && !skipped && saved === undefined;
  const stuck = useStuck(askable, 120_000);
  const teacher = useTeacherOptional();
  /** 多选题改选项次数：够三次就让老师提醒一句。 */
  const changes = useRef(0);

  useEffect(() => {
    if (!stuck || !loaded || !teacher) return;
    const { question, section } = loaded;
    teacher.consider({
      elapsedMs: 120_000,
      target: question.id,
      question: question.stem.trim() || section.material || undefined,
      options: question.options,
      concept: question.topic,
    });
  }, [stuck, loaded, teacher]);

  useEffect(() => {
    if (!questionId) return;
    let live = true;
    fetchQuestion(questionId).then(
      (body) => {
        if (live) setLoaded(body);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [questionId]);

  useEffect(() => {
    if (open && loaded) shownAt.current ??= performance.now();
  }, [open, loaded]);

  // 重开历史会话时卡片里只有学生当时的选择，答案要再问一次后端才拿得到；
  // 作答按 tool_call_id 幂等，重问不会多记一次。
  useEffect(() => {
    if (!loaded || !questionId || saved === undefined || "skipped" in saved || result || restored.current) return;
    restored.current = true;
    setPicked(Array.isArray(saved.choice) ? saved.choice : [saved.choice]);
    submitAttempt({ question_id: questionId, attempt_id: tool.key, choice: saved.choice }).then(setResult, () =>
      setError("没能取回这道题的答案"),
    );
  }, [loaded, questionId, saved, result, tool.key]);

  async function answer(choice: number | number[]) {
    if (!questionId || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    setPicked(Array.isArray(choice) ? choice : [choice]);
    const start = shownAt.current;
    try {
      const attempt = await submitAttempt({ question_id: questionId, attempt_id: tool.key, choice });
      setResult(attempt);
      teacher?.recordAnswer({
        concept: attempt.concept || loaded?.question.topic,
        correct: attempt.correct === true,
        question: loaded?.question.stem,
        options: loaded?.question.options,
        target: questionId,
      });
      const elapsed = timed && start !== undefined ? Math.round(performance.now() - start) : undefined;
      onAnswer(elapsed === undefined ? { choice } : { choice, elapsed_ms: elapsed });
    } catch (failure) {
      setPicked([]);
      setError(failure instanceof Error ? failure.message : "提交失败，请稍后再试");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function pick(index: number) {
    const question = loaded?.question;
    if (!question) return;
    if (!isMultiple(question.kind)) {
      void answer(index);
      return;
    }
    changes.current += 1;
    if (changes.current >= 3) {
      teacher?.consider({
        changes: changes.current,
        target: question.id,
        question: question.stem,
        options: question.options,
        concept: question.topic,
      });
    }
    setPicked((current) =>
      current.includes(index) ? current.filter((item) => item !== index) : [...current, index].sort((a, b) => a - b),
    );
  }

  function skip() {
    if (skipLock.current) return;
    skipLock.current = true;
    setSkipped(true);
    onAnswer({ skipped: true });
  }

  function ask(kind: "why" | "variant" | "teach", text: string) {
    if (!onAsk || asked.current.has(kind)) return;
    asked.current.add(kind);
    onAsk(text);
  }

  if (!questionId) {
    return (
      <section className="bank-card" aria-label="真题" aria-busy="true">
        <LoadingInline>正在取真题…</LoadingInline>
      </section>
    );
  }
  if (failed) {
    return (
      <section className="bank-card" aria-label="真题">
        <p className="bank-status">这道真题暂时取不到。</p>
        {open && (
          <Button type="text" size="small" disabled={busy} onClick={skip}>
            跳过
          </Button>
        )}
      </section>
    );
  }
  if (!loaded) {
    return (
      <section className="bank-card" aria-label="真题" aria-busy="true">
        <LoadingInline>正在取真题…</LoadingInline>
      </section>
    );
  }

  const { question, section } = loaded;
  const multiple = isMultiple(question.kind);
  const placeholderStem = question.stem.includes("见材料");
  const hintQuestion = question.stem.trim() || section.material || undefined;
  // 阅读题的小题题干常常只有「见材料」，教学提问里补上材料才够判断。
  const teaching = {
    stem: placeholderStem && section.material ? section.material : question.stem,
    options: question.options,
    selected: picked,
    correct: result?.answer.choices ?? [],
    concept: question.topic || result?.concept || "",
  };
  return (
    <section className="bank-card" aria-label="真题" aria-busy={busy || undefined}>
      <header className="bank-question-head">
        <h3>{questionTitle(question)}</h3>
        <div className="bank-head-tags">
          <VerifyTag verify={question.verify} />
          {question.topic && <span className="bank-topic">{question.topic}</span>}
          {question.score !== null && <span className="bank-score">{question.score} 分</span>}
          <span className="bank-estimate">建议 {suggestedMinutes(question)} 分钟</span>
        </div>
      </header>
      {section.material && <MaterialBlock title={section.title} material={section.material} />}
      {question.stem && !placeholderStem && (
        <div className="bank-stem">
          <BankMarkdown text={question.stem} />
        </div>
      )}
      <QuestionImages question={question} />
      <ChoiceOptions
        question={question}
        picked={picked}
        onPick={pick}
        result={result}
        disabled={busy}
        adaptive
      />
      {isChoice(question.kind) && question.options.length === 0 && (
        <p className="bank-note">这道题的选项在原图里，暂时不能直接点选。</p>
      )}
      {askable && (
        <HintPanel
          stuck={stuck}
          request={(level) =>
            fetchAssist({
              trigger: "hint_request",
              level,
              question: hintQuestion,
              options: question.options,
              concept: question.topic,
            })
          }
        />
      )}
      {multiple && askable && (
        <Button
          type="primary"
          size="small"
          loading={busy}
          disabled={picked.length === 0}
          onClick={() => void answer(picked)}
        >
          提交
        </Button>
      )}
      {result && <AnswerReview result={result} />}
      {result && isChoice(question.kind) && result.correct !== null && onAsk && (
        <div className="bank-tools">
          {result.correct ? (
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
        </div>
      )}
      {skipped && <p className="bank-status">已跳过</p>}
      {askable && (
        <Button type="text" size="small" disabled={busy} onClick={skip}>
          跳过
        </Button>
      )}
      {error && (
        <p className="bank-status" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
