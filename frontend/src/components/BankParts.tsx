import { CheckCircleFilled, CloseCircleFilled, LoadingOutlined } from "@ant-design/icons";
import { Collapse, Tag } from "antd";

import { useBankAsset, useBankMarkdown } from "../hooks/useBankAssets";
import {
  type Attempt,
  type BankQuestion,
  type Verify,
  extraImages,
  isMultiple,
  letters,
  markBlanks,
  verifyLabel,
} from "../lib/bank";
import { Markdown } from "./Markdown";

const LETTERS = "ABCDEFGH";

const VERIFY_COLOR: Record<Verify, string> = {
  ok: "success",
  manual: "processing",
  single_source: "default",
  missing_answer: "warning",
};

/** 题库里的 Markdown 可能带 `/bank/assets/…` 的配图地址，`<img>` 带不了访问令牌，先换成 blob 地址。 */
export function BankMarkdown({ text, blanks = false }: { text: string; blanks?: boolean }) {
  const content = useBankMarkdown(blanks ? markBlanks(text) : text);
  return <Markdown final>{content}</Markdown>;
}

export function VerifyTag({ verify }: { verify: Verify }) {
  return <Tag color={VERIFY_COLOR[verify]}>{verifyLabel(verify)}</Tag>;
}

/** 题图取不到时留一句说明，不把整道题变成错误。 */
export function BankImage({ path }: { path: string }) {
  const url = useBankAsset(path);
  if (url === undefined) {
    return (
      <p className="bank-image-note">
        <LoadingOutlined /> 题图加载中…
      </p>
    );
  }
  if (url === null) return <p className="bank-image-note">题图没能加载。</p>;
  return <img className="bank-image" src={url} alt="题图" />;
}

export function QuestionImages({ question }: { question: Pick<BankQuestion, "stem" | "images"> }) {
  const paths = extraImages(question);
  if (paths.length === 0) return null;
  return (
    <div className="bank-images">
      {paths.map((path) => (
        <BankImage key={path} path={path} />
      ))}
    </div>
  );
}

interface OptionsProps {
  question: BankQuestion;
  picked: number[];
  onPick: (index: number) => void;
  result?: Attempt;
  /** 完形、Part B 的小题排成一行。 */
  compact?: boolean;
  /** Part B 的选项在整页上方列一次，这里只点字母。 */
  lettersOnly?: boolean;
  /** 这一题正在提交：再点会发出第二次作答、重复记账。 */
  disabled?: boolean;
}

export function ChoiceOptions({
  question,
  picked,
  onPick,
  result,
  compact,
  lettersOnly,
  disabled,
}: OptionsProps) {
  const correct = result?.answer.choices ?? [];
  const revealed = result !== undefined;
  const multiple = isMultiple(question.kind);
  const className = ["bank-options", compact ? "is-compact" : "", lettersOnly ? "is-letters" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={className} role={multiple ? "group" : "radiogroup"} aria-label="选项">
      {question.options.map((option, index) => {
        const chosen = picked.includes(index);
        const right = revealed && correct.includes(index);
        const wrong = revealed && chosen && !correct.includes(index);
        const classes = ["bank-option", chosen ? "is-picked" : "", right ? "is-correct" : "", wrong ? "is-wrong" : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={index}
            type="button"
            className={classes}
            aria-pressed={chosen}
            disabled={revealed || disabled}
            onClick={() => onPick(index)}
          >
            <span className="bank-letter">{LETTERS[index]}</span>
            {!lettersOnly && (
              <span className="bank-option-text">{compact ? option : <BankMarkdown text={option} />}</span>
            )}
            {right && <CheckCircleFilled aria-label="正确答案" />}
            {wrong && <CloseCircleFilled aria-label="你选的，不对" />}
          </button>
        );
      })}
    </div>
  );
}

export function AnswerReview({ result }: { result: Attempt }) {
  const correct = result.answer.choices ?? [];
  const reference = result.answer.text;
  return (
    <div className="bank-review">
      <p className="bank-verdict">
        {result.correct === null ? "文本题没有自动批改，下面是参考答案" : result.correct ? "答对了" : "答错了"}
        {correct.length > 0 && <span> · 正确答案 {letters(correct)}</span>}
      </p>
      {reference && (
        <div className="bank-reference">
          <span className="bank-label">参考答案</span>
          <BankMarkdown text={reference} />
        </div>
      )}
      {result.explanation && <BankMarkdown text={result.explanation} />}
      {result.solution && (
        <div className="bank-reference">
          <span className="bank-label">解答</span>
          <BankMarkdown text={result.solution} />
        </div>
      )}
      {result.correct === null && <p className="bank-note">文本题没有自动判分，可以用下面的 AI 批改按采分点估分。</p>}
      {result.concept && <Tag className="bank-concept">{result.concept}</Tag>}
    </div>
  );
}

/** 材料（英语篇章、完形正文）：默认展开，能收起。 */
export function MaterialBlock({ title, material, blanks }: { title: string; material: string; blanks?: boolean }) {
  return (
    <Collapse
      className="bank-material"
      size="small"
      defaultActiveKey={["material"]}
      items={[
        {
          key: "material",
          label: title || "材料",
          children: <BankMarkdown text={material} blanks={blanks} />,
        },
      ]}
    />
  );
}
