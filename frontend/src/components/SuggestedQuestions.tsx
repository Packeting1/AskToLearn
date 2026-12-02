import { BulbOutlined } from "@ant-design/icons";

import { SUGGEST_SHOWN } from "../lib/suggest";
import "../styles/suggested.css";

interface SuggestedQuestionsProps {
  items: string[];
  /** 点一条就直接发出去。 */
  onPick: (text: string) => void;
}

/** 输入框上方一行追问建议：每条只有几个字，点一下等于直接发出去。 */
export function SuggestedQuestions({ items, onPick }: SuggestedQuestionsProps) {
  // 只排一行：多了就横向挤，宁可不显示。
  const shown = items.slice(0, SUGGEST_SHOWN);
  if (shown.length === 0) return null;
  return (
    <div className="suggested" role="group" aria-label="可能想问的问题">
      <span className="suggested-title" aria-hidden>
        <BulbOutlined />
      </span>
      <div className="suggested-list">
        {shown.map((text) => (
          <button key={text} type="button" className="suggested-chip" onClick={() => onPick(text)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
