import { Alert, Tag } from "antd";

import { type BankQuestion, matchedLabel, questionTitle } from "../lib/bank";
import type { Found } from "../hooks/useBankSearch";
import { LoadingBlock } from "./Loading";

/** 结果列表里的题干：去掉题图和公式定界符，太长截断。 */
function preview(stem: string): string {
  const text = stem
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\${1,2}/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

interface Props {
  shown: Found | undefined;
  onOpen: (question: BankQuestion) => void;
}

/** 搜索结果：每条带「关键词 / 语义 / 两者」徽标，点一条打开这道题。 */
export function BankSearchList({ shown, onOpen }: Props) {
  return (
    <div className="bank-search">
      {!shown && <LoadingBlock label="正在搜索" size={22} />}
      {shown?.error && <Alert type="warning" showIcon title={shown.error} />}
      {shown && !shown.error && shown.hits.length === 0 && (
        <Alert type="info" showIcon title={`没有找到和「${shown.query}」相关的题，换个说法或放宽筛选。`} />
      )}
      {shown && shown.hits.length > 0 && (
        <>
          <p className="bank-search-note" role="status">
            找到 {shown.total} 道
            {shown.semantic ? "（关键词和语义一起排的序）" : "（只用了关键词）"}
          </p>
          <ul className="bank-search-list">
            {shown.hits.map((hit) => (
              <li key={hit.question.id}>
                <button type="button" onClick={() => onOpen(hit.question)}>
                  <span className="bank-search-title">
                    {questionTitle(hit.question)}
                    <Tag className={`bank-match bank-match-${hit.matched}`}>{matchedLabel(hit.matched)}</Tag>
                  </span>
                  <span className="bank-search-stem">{preview(hit.question.stem)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
