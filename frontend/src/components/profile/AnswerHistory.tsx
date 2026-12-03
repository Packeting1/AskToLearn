import { Alert, App as AntApp, Button, Empty, Segmented, Select, Tag } from "antd";
import { useCallback, useEffect, useState } from "react";

import {
  ANSWERS_PAGE,
  type AnswerRecord,
  answerPrompt,
  fetchAnswers,
  hasSnapshot,
  optionLine,
} from "../../lib/answers";
import { formatDuration } from "../../lib/insights";
import { fetchLearning } from "../../lib/learning";
import { Skeleton, SkeletonGroup } from "../Loading";
import { Markdown } from "../Markdown";
import { Sheet } from "../settings/Sheet";

interface AnswerHistoryProps {
  onClose: () => void;
  onBack: () => void;
  /** 把拼好的提问预填进新会话（不发送）。 */
  onAsk: (text: string) => void;
}

type Filter = "all" | "right" | "wrong";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "right", label: "答对" },
  { value: "wrong", label: "答错" },
];

function when(at: string): string {
  const moment = new Date(at);
  if (Number.isNaN(moment.getTime())) return at;
  return moment.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** 首次进入用骨架，而不是把页面换成一行转圈：卡片高度先占住，读回来时不跳。 */
function AnswerSkeleton() {
  return (
    <SkeletonGroup label="正在读取答题记录" className="answer-skeleton">
      {[0, 1, 2].map((index) => (
        <div key={index} className="answer-card">
          <Skeleton width="34%" height={12} />
          <Skeleton width={index === 2 ? "62%" : "88%"} height={15} />
          <Skeleton width="46%" height={13} />
        </div>
      ))}
    </SkeletonGroup>
  );
}

function AnswerCard({ record, onAsk }: { record: AnswerRecord; onAsk: (text: string) => void }) {
  return (
    <li className="answer-card">
      <div className="answer-meta">
        <Tag color={record.correct ? "success" : "error"}>{record.correct ? "答对" : "答错"}</Tag>
        <span className="answer-concept">{record.concept}</span>
        <span>{when(record.at)}</span>
        {record.elapsed_ms !== null && <span>用时 {formatDuration(record.elapsed_ms)}</span>}
      </div>
      {hasSnapshot(record) ? (
        <>
          <div className="answer-question">
            <Markdown final>{record.question}</Markdown>
          </div>
          <ul className="answer-options">
            {record.options.map((option, index) => {
              const right = index === record.answer;
              const mine = index === record.choice;
              return (
                <li
                  key={index}
                  className={`answer-option${right ? " is-answer" : ""}${mine ? " is-choice" : ""}`}
                >
                  {optionLine(option, index)}
                  {right && <span className="answer-flag">正确答案</span>}
                  {mine && !right && <span className="answer-flag">你选的</span>}
                </li>
              );
            })}
          </ul>
          <div className="answer-card-actions">
            <Button size="small" onClick={() => onAsk(answerPrompt(record, "redo"))}>
              再做一遍
            </Button>
            <Button size="small" onClick={() => onAsk(answerPrompt(record, "explain"))}>
              问问 AI
            </Button>
          </div>
        </>
      ) : (
        <p className="settings-footnote">这道题的题干没有留下。</p>
      )}
    </li>
  );
}

/** 答题记录：按知识点、对错筛选，往下翻页；题干来自作答时存的快照。 */
export function AnswerHistory({ onClose, onBack, onAsk }: AnswerHistoryProps) {
  const { message } = AntApp.useApp();
  const [concepts, setConcepts] = useState<string[]>([]);
  const [concept, setConcept] = useState<string>();
  const [filter, setFilter] = useState<Filter>("all");
  /** 读回来的一页；`key` 对不上当前筛选就是在加载，不用另一个 loading 状态。 */
  const [page, setPage] = useState<{
    key: string;
    items: AnswerRecord[];
    total: number;
    missing: boolean;
  }>();
  const [failedKey, setFailedKey] = useState<string>();
  const [exhaustedKey, setExhaustedKey] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  /** 重试时加一，换一个 key 重新读第一页。 */
  const [attempt, setAttempt] = useState(0);

  const correct = filter === "all" ? undefined : filter === "right";
  const key = `${concept ?? ""}|${filter}|${attempt}`;
  const loading = page?.key !== key && failedKey !== key;
  const exhausted = exhaustedKey === key;

  useEffect(() => {
    const controller = new AbortController();
    fetchLearning(controller.signal)
      .then((view) => {
        if (controller.signal.aborted) return;
        const names = [...view.weak, ...view.recent].map((item) => item.display);
        setConcepts([...new Set(names)]);
      })
      .catch(() => {
        // 知识点列表只是筛选选项，读不到就不给下拉，记录本身照常显示。
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchAnswers({ concept, correct, limit: ANSWERS_PAGE }, controller.signal).then(
      (found) => {
        if (controller.signal.aborted) return;
        setPage({
          key,
          items: found?.items ?? [],
          total: found?.total ?? 0,
          missing: found === undefined,
        });
        setFailedKey(undefined);
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setFailedKey(key);
        void message.error(reason instanceof Error ? reason.message : "读不到答题记录");
      },
    );
    return () => controller.abort();
  }, [key, concept, correct, message]);

  const loadMore = useCallback(async () => {
    const last = page?.items[page.items.length - 1];
    if (!page || !last || loadingMore) return;
    setLoadingMore(true);
    try {
      const found = await fetchAnswers({
        concept,
        correct,
        limit: ANSWERS_PAGE,
        before: last.at,
      });
      if (found === undefined) {
        setPage((current) =>
          current?.key === key ? { ...current, missing: true } : current,
        );
        return;
      }
      // `at` 只精确到秒，同一秒里的几条会跨页重复，按 id 去重。
      const seen = new Set(page.items.map((item) => item.id));
      const added = found.items.filter((item) => !seen.has(item.id));
      if (added.length === 0) setExhaustedKey(key);
      setPage((current) =>
        current?.key === key
          ? { ...current, items: [...current.items, ...added], total: found.total }
          : current,
      );
    } catch (reason) {
      void message.error(reason instanceof Error ? reason.message : "读不到更多记录");
    } finally {
      setLoadingMore(false);
    }
  }, [page, concept, correct, key, loadingMore, message]);

  const hasMore = page !== undefined && !page.missing && !exhausted && page.items.length < page.total;

  return (
    <Sheet title="答题记录" onClose={onClose} onBack={onBack}>
      <div className="sheet-page">
        {page?.missing ? (
          <p className="settings-footnote">这个后端还没有答题记录接口，升级后端后再看。</p>
        ) : (
          <>
            <div className="answer-filters">
              <Select
                allowClear
                placeholder="全部知识点"
                aria-label="按知识点筛选"
                value={concept}
                options={concepts.map((name) => ({ value: name, label: name }))}
                onChange={(value?: string) => setConcept(value || undefined)}
                className="answer-concept-filter"
              />
              <Segmented
                aria-label="按对错筛选"
                value={filter}
                options={FILTERS}
                onChange={(value) => setFilter(value as Filter)}
              />
              {page?.key === key && (
                <span className="settings-footnote">共 {page.total} 条</span>
              )}
            </div>
            {failedKey === key ? (
              <Alert
                type="error"
                showIcon
                title="读不到答题记录，确认后端连着再试。"
                action={
                  <Button size="small" onClick={() => setAttempt((value) => value + 1)}>
                    重试
                  </Button>
                }
              />
            ) : loading || !page ? (
              <AnswerSkeleton />
            ) : page.items.length === 0 ? (
              <Empty description="还没有答题记录，做题时答过的题会记在这里" />
            ) : (
              <>
                <ul className="answer-list">
                  {page.items.map((record) => (
                    <AnswerCard key={record.id} record={record} onAsk={onAsk} />
                  ))}
                </ul>
                {hasMore && (
                  <div className="answer-more">
                    <Button loading={loadingMore} onClick={() => void loadMore()}>
                      加载更多
                    </Button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
