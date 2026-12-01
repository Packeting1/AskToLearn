import { CheckCircleFilled, CloseCircleFilled } from "@ant-design/icons";
import { Button, Collapse, Empty, Tag } from "antd";
import { useRef, useState } from "react";

import { type Mistake, answerMistake, deleteMistake, mistakePrompt } from "../lib/mistakes";
import { DeleteButton } from "./LearningControls";
import { Markdown } from "./Markdown";

const LETTERS = "ABCDE";

interface MistakeReviewProps {
  mistakes: Mistake[];
  change: (action: () => Promise<unknown>) => Promise<void>;
  onAsk: (text: string) => void;
}

function MistakeCard({
  mistake,
  onAnswered,
  change,
  onAsk,
}: {
  mistake: Mistake;
  onAnswered: (id: string) => void;
  change: MistakeReviewProps["change"];
  onAsk: (text: string) => void;
}) {
  const [redo, setRedo] = useState(false);
  const [picked, setPicked] = useState<number>();
  const shownAt = useRef(0);

  function start() {
    shownAt.current = performance.now();
    setPicked(undefined);
    setRedo(true);
  }

  /** `at` 是点击事件的时间戳，和 performance.now() 同一条时间线。 */
  function choose(choice: number, at: number) {
    setPicked(choice);
    onAnswered(mistake.id);
    void change(() => answerMistake(mistake.id, choice, Math.round(at - shownAt.current)));
  }

  const revealed = redo && picked !== undefined;
  return (
    <li className="mistake-card">
      <div className="mistake-question">
        <Markdown final>{mistake.question}</Markdown>
      </div>
      {redo ? (
        <div className="quiz-options" role="group" aria-label="选项">
          {mistake.options.map((option, index) => {
            const correct = revealed && index === mistake.answer;
            const wrong = revealed && index === picked && index !== mistake.answer;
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
            你当时选的：{LETTERS[mistake.choice]}. {mistake.options[mistake.choice]}
          </li>
          <li className="mistake-right">
            正确答案：{LETTERS[mistake.answer]}. {mistake.options[mistake.answer]}
          </li>
        </ul>
      )}
      {(!redo || revealed) && mistake.explanation && (
        <div className="quiz-explanation">
          <Markdown final>{mistake.explanation}</Markdown>
        </div>
      )}
      <div className="mistake-actions">
        {mistake.resolved_at && <Tag color="success">已攻克</Tag>}
        {(!redo || revealed) && (
          <Button size="small" onClick={start}>
            再做一遍
          </Button>
        )}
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
export function MistakeReview({ mistakes, change, onAsk }: MistakeReviewProps) {
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (mistake: Mistake) => mistake.resolved_at === null || touched.has(mistake.id);
  const open = mistakes.filter(isOpen);
  const resolved = mistakes.filter((mistake) => !isOpen(mistake));
  const shared = {
    change,
    onAsk,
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
