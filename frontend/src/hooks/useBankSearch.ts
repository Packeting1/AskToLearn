import { useEffect, useState } from "react";

import { type BankQuestion, type Matched, type Subject, fetchQuestions, searchBank } from "../lib/bank";

const SEARCH_LIMIT = 20;
/** 边打字边搜：停手这么久才发请求。 */
const SEARCH_DEBOUNCE = 300;

export interface Found {
  /** 这一批结果对应哪次输入，输入变了就先不显示，免得闪一下上次的结果。 */
  query: string;
  hits: { question: BankQuestion; matched: Matched }[];
  semantic: boolean;
  total: number;
  error?: string;
}

/** 搜索框的字和结果：配了嵌入走混合检索，否则只按关键词。清空搜索词就回到随机抽题。 */
export function useBankSearch(enabled: boolean, subject: Subject, embedding: boolean) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>();

  useEffect(() => {
    const text = query.trim();
    if (!enabled || !text) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const request = embedding
        ? searchBank({ q: text, subject, limit: SEARCH_LIMIT }, controller.signal).then((body) => ({
            query: text,
            hits: body.results.map((hit) => ({ question: hit.question, matched: hit.matched })),
            semantic: body.semantic,
            total: body.total,
          }))
        : fetchQuestions({ q: text, subject, limit: SEARCH_LIMIT }, controller.signal).then((body) => ({
            query: text,
            hits: body.questions.map((question) => ({ question, matched: "keyword" as const })),
            semantic: false,
            total: body.total,
          }));
      request.then(
        (result) => {
          if (!controller.signal.aborted) setFound(result);
        },
        () => {
          if (controller.signal.aborted) return;
          setFound({ query: text, hits: [], semantic: false, total: 0, error: "搜索失败，确认后端已导入题库。" });
        },
      );
    }, SEARCH_DEBOUNCE);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, query, subject, embedding]);

  function clear() {
    setQuery("");
    setFound(undefined);
  }

  // 输入变了就先把上一批结果藏起来：它对应的是旧输入。
  const shown = found && found.query === query.trim() ? found : undefined;
  return { query, setQuery, shown, clear };
}
