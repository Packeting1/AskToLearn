import { CheckCircleFilled, CloseCircleFilled } from "@ant-design/icons";
import { Button, Collapse, Empty, Tag } from "antd";
import { useRef, useState } from "react";

import {
  type Mistake,
  answerMistake,
  deleteMistake,
  findQuestionId,
  isTextMistake,
  mistakePrompt,
  textOf,
} from "../lib/mistakes";
import { DeleteButton } from "./LearningControls";
import { Markdown } from "./Markdown";

const LETTERS = "ABCDE";

interface MistakeReviewProps {
  onPractice?: (seed: { topic: string; source: string }) => void;
  mistakes: Mistake[];
  change: (action: () => Promise<unknown>) => Promise<void>;
  onAsk: (text: string) => void;
  /** 主观题错题的「再批一次」：打开题库里这道题的批改页。 */
  onRegrade?: (questionId: string, text: string) => void;
}

function MistakeCard({
  mistake,
  onAnswered,
  change,
  onAsk,
  onPractice,
  onRegrade,
}: {
  mistake: Mistake;
  onAnswered: (id: string) => void;
  change: MistakeReviewProps["change"];
  onPractice?: MistakeReviewProps["onPractice"];
  onAsk: (text: string) => void;
  onRegrade?: MistakeReviewProps["onRegrade"];
}) {
  const [redo, setRedo] = useState(false);
  const [picked, setPicked] = useState<number>();
  const [error, setError] = useState<string>();
  const [regrading, setRegrading] = useState(false);
  const shownAt = useRef(0);
  /** 快速连点两个选项时 picked 还没更新，第二次也会发作答；用 ref 挡住。 */
  const answered = useRef(false);
  const textMistake = isTextMistake(mistake);

  function start() {
    shownAt.current = performance.now();
    answered.current = false;
    setPicked(undefined);
    setRedo(true);
  }

  /** `at` 是点击事件的时间戳，和 performance.now() 同一条时间线。 */
  function choose(choice: number, at: number) {
    if (answered.current) return;
    answered.current = true;
    setPicked(choice);
    onAnswered(mistake.id);
    void change(() => answerMistake(mistake.id, choice, Math.round(at - shownAt.current)));
  }

  async function regrade() {
    if (!onRegrade || regrading) return;
    setRegrading(true);
    setError(undefined);
    try {
      const questionId = mistake.question_id ?? (await findQuestionId(mistake.question));
      if (questionId) onRegrade(questionId, textOf(mistake.choice));
      else setError("题库里找不到这道题，可能题库换过了。");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "题目没取到，检查后端连接。");
    } finally {
      setRegrading(false);
    }
  }

  const revealed = redo && picked !== undefined;
  return (
    <li className="mistake-card">
      <div className="mistake-question">
        <Markdown final>{mistake.question}</Markdown>
      </div>
      {textMistake ? (
        <ul className="mistake-answers">
          <li className="mistake-wrong">
            我的答案：
            <Markdown final>{textOf(mistake.choice) || "（只交了图片）"}</Markdown>
          </li>
          <li className="mistake-right">
            参考答案：<Markdown final>{textOf(mistake.answer)}</Markdown>
          </li>
        </ul>
      ) : redo ? (
        <div className="quiz-options" role="group" aria-label="选项">
          {mistake.options.map((option, index) => {
            const correct = revealed && index === (mistake.answer as number);
            const wrong = revealed && index === picked && index !== (mistake.answer as number);
            return (
              <button
                key={index}
                type="button"
                className={`quiz-option${correct ? " is-correct" : ""}${wrong ? " is-wrong" : ""}`}
                disabled={revealed}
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
      ) : (
        <ul className="mistake-answers">
          <li className="mistake-wrong">
            你当时选的：{LETTERS[mistake.choice as number]}. {mistake.options[mistake.choice as number]}
          </li>
          <li className="mistake-right">
            正确答案：{LETTERS[mistake.answer as number]}. {mistake.options[mistake.answer as number]}
          </li>
        </ul>
      )}
      {(!redo || revealed) && mistake.explanation && (
        <div className="quiz-explanation" aria-live="polite">
          <Markdown final>{mistake.explanation}</Markdown>
        </div>
      )}
      {error && (
        <p className="bank-note" role="alert">
          {error}
        </p>
      )}
      <div className="mistake-actions">
        {mistake.resolved_at && <Tag color="success">已攻克</Tag>}
        {!textMistake && (!redo || revealed) && (
          <Button size="small" onClick={start}>
            再做一遍
          </Button>
        )}
        {textMistake && onRegrade && (
          <Button size="small" loading={regrading} onClick={() => void regrade()}>
            再批一次
          </Button>
        )}
        {onPractice && <Button size="small" onClick={() => onPractice({ topic: mistake.concept, source: "错题本" })}>AI 短练</Button>}
        <Button size="small" onClick={() => onAsk(mistakePrompt(mistake))}>
          问问 AI
        </Button>
        <DeleteButton
          label={`删除错题：${mistake.question.slice(0, 20)}`}
          title="删除这道错题？"
          onConfirm={() => void change(() => deleteMistake(mistake.id))}
        />
      </div>
    </li>
  );
}

function ConceptMistakes({
  mistakes,
  ...rest
}: { mistakes: Mistake[] } & Omit<Parameters<typeof MistakeCard>[0], "mistake">) {
  const byConcept = new Map<string, Mistake[]>();
  for (const mistake of mistakes) {
    const name = mistake.concept || "未归类";
    byConcept.set(name, [...(byConcept.get(name) ?? []), mistake]);
  }
  return [...byConcept].map(([concept, items]) => (
    <div key={concept} className="concept-group">
      <h4 className="learning-subhead">{concept}</h4>
      <ul className="learner-list">
        {items.map((mistake) => (
          <MistakeCard key={mistake.id} mistake={mistake} {...rest} />
        ))}
      </ul>
    </div>
  ));
}

/** 错题本：未攻克在前；刚在这里做过的题留在原位，免得答对后解析一闪就没了。 */
export function MistakeReview({ mistakes, change, onAsk, onPractice, onRegrade }: MistakeReviewProps) {
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (mistake: Mistake) => mistake.resolved_at === null || touched.has(mistake.id);
  const open = mistakes.filter(isOpen);
  const resolved = mistakes.filter((mistake) => !isOpen(mistake));
  const shared = {
    change,
    onAsk,
    onPractice,
    onRegrade,
    onAnswered: (id: string) => setTouched((current) => new Set(current).add(id)),
  };

  if (mistakes.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有错题，做错的题会自动收在这里" />;
  }
  return (
    <>
      <ConceptMistakes mistakes={open} {...shared} />
      {resolved.length > 0 && (
        <Collapse
          ghost
          items={[
            {
              key: "resolved",
              label: `已攻克 (${resolved.length})`,
              children: <ConceptMistakes mistakes={resolved} {...shared} />,
            },
          ]}
        />
      )}
    </>
  );
}
