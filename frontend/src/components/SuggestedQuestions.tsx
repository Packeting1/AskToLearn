import { BulbOutlined } from "@ant-design/icons";

import "../styles/suggested.css";

interface SuggestedQuestionsProps {
  items: string[];
  /** 点一条就直接发出去。 */
  onPick: (text: string) => void;
}

/** 输入框上方的追问建议：点一下等于直接把这句话发出去。 */
export function SuggestedQuestions({ items, onPick }: SuggestedQuestionsProps) {
  if (items.length === 0) return null;
  return (
    <div className="suggested" role="group" aria-label="可能想问的问题">
      <span className="suggested-title">
        <BulbOutlined aria-hidden />
        接着问
      </span>
      <div className="suggested-list">
        {items.map((text) => (
          <button key={text} type="button" className="suggested-chip" onClick={() => onPick(text)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
