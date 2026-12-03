import { Input } from "antd";

import { MAX_TEXT_ANSWER, SCALE_LABELS, type SurveyQuestion } from "../../lib/survey";

interface SurveyFieldProps {
  question: SurveyQuestion;
  value: unknown;
  /** 传 `null` 表示清掉这一题（再点一次选中的项）。 */
  onChange: (value: unknown) => void;
}

function chosenIndexes(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter((item): item is number => typeof item === "number")
    : [];
}

/** 五种题型各自的控件；都做成"再点一次取消"，问卷里选错了要能改回没答。 */
export function SurveyField({ question, value, onChange }: SurveyFieldProps) {
  if (question.kind === "scale") {
    return (
      <div className="survey-scale" role="group" aria-label={question.text}>
        {SCALE_LABELS.map((label, index) => (
          <button
            key={label}
            type="button"
            aria-pressed={value === index}
            className={value === index ? "survey-chip is-picked" : "survey-chip"}
            onClick={() => onChange(value === index ? null : index)}
          >
            <span className="survey-chip-score">{index}</span>
            <span>{label}</span>
          </button>
        ))}
      </div>
    );
  }

  if (question.kind === "single" || question.kind === "multi") {
    const multi = question.kind === "multi";
    const picked = multi ? chosenIndexes(value) : [];
    return (
      <div
        className="survey-options"
        role={multi ? "group" : "radiogroup"}
        aria-label={question.text}
      >
        {(question.options ?? []).map((option, index) => {
          const isPicked = multi ? picked.includes(index) : value === index;
          return (
            <button
              key={option}
              type="button"
              role={multi ? undefined : "radio"}
              aria-checked={multi ? undefined : isPicked}
              aria-pressed={multi ? isPicked : undefined}
              className={isPicked ? "survey-option is-picked" : "survey-option"}
              onClick={() => {
                if (!multi) {
                  onChange(isPicked ? null : index);
                  return;
                }
                const next = isPicked
                  ? picked.filter((item) => item !== index)
                  : [...picked, index];
                onChange(next.length > 0 ? next.sort((a, b) => a - b) : null);
              }}
            >
              {option}
            </button>
          );
        })}
      </div>
    );
  }

  if (question.kind === "date") {
    return (
      <Input
        type="date"
        className="survey-input"
        aria-label={question.text}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value || null)}
      />
    );
  }

  return (
    <Input.TextArea
      className="survey-input"
      aria-label={question.text}
      value={typeof value === "string" ? value : ""}
      placeholder={question.hint ?? ""}
      maxLength={MAX_TEXT_ANSWER}
      autoSize={{ minRows: 1, maxRows: 4 }}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
