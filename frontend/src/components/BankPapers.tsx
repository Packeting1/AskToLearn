import { Alert, Button, Empty } from "antd";
import { useEffect, useRef, useState } from "react";

import {
  type Attempt,
  type BankPaper,
  type BankQuestion,
  type MarkKind,
  type PaperDetail,
  SUBJECTS,
  fetchPaper,
  fetchPapers,
  pageMark,
  pagesOf,
} from "../lib/bank";
import { Skeleton, SkeletonGroup } from "./Loading";
import { QuestionPage, type SubmitInput } from "./BankQuestion";
import { NumberStrip } from "./NumberStrip";

interface Props {
  /** 抽屉开着且当前在试卷页签。 */
  active: boolean;
  results: Record<string, Attempt>;
  vision?: boolean;
  onSubmit: (question: BankQuestion, input: SubmitInput) => Promise<void>;
  onReset: (question: BankQuestion) => void;
  onAsk?: (text: string, images?: File[]) => void;
  onPractice?: (topic: string) => void;
  onBookmark?: (text: string) => void;
  marks?: Record<string, MarkKind>;
  onMark?: (questionId: string, kind: MarkKind) => Promise<MarkKind | null>;
  /** 打开草稿纸：key 用来分开存每份卷的笔迹，title 写在草稿顶部。 */
  onBoard?: (key: string, title: string) => void;
}

/** 试卷页签：按科目列出每一年的整卷；打开后一页一题，底部题号条贴着窗口下沿。 */
export function BankPapers({
  active,
  results,
  vision,
  onSubmit,
  onReset,
  onAsk,
  onPractice,
  onBookmark,
  marks,
  onMark,
  onBoard,
}: Props) {
  const [papers, setPapers] = useState<BankPaper[]>();
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<string>();
  const [paper, setPaper] = useState<{ detail: PaperDetail; at: number }>();
  const [enter, setEnter] = useState<"next" | "prev">();
  /** 每份卷看到第几题：回列表再进来接着上次那页，不用从头翻。 */
  const positions = useRef<Record<string, number>>({});
  // 同一帧里的第二次点击读到的 busy 还是 false。
  const openingRef = useRef(false);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void fetchPapers(undefined, controller.signal).then(
      (list) => {
        if (controller.signal.aborted) return;
        setPapers(list);
        setFailed(false);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [active, reloadKey]);

  async function open(id: string) {
    if (openingRef.current) return;
    openingRef.current = true;
    setBusy(true);
    setOpening(id);
    setNotice(undefined);
    try {
      setEnter(undefined);
      const detail = await fetchPaper(id);
      const pages = pagesOf(detail);
      if (pages.length === 0) {
        setNotice("这份试卷里还没有题目。");
        return;
      }
      setPaper({ detail, at: Math.min(positions.current[id] ?? 0, pages.length - 1) });
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : "试卷打不开，检查后端是否已导入题库。");
    } finally {
      openingRef.current = false;
      setBusy(false);
      setOpening(undefined);
    }
  }

  function go(index: number) {
    if (!paper) return;
    setEnter(index > paper.at ? "next" : "prev");
    positions.current[paper.detail.paper.id] = index;
    setPaper({ detail: paper.detail, at: index });
  }

  const pages = paper ? pagesOf(paper.detail) : [];
  const page = paper && pages.length > 0 ? pages[paper.at] : undefined;

  if (paper && page) {
    const doneCount = pages.filter((item) => item.questions.every((question) => results[question.id])).length;
    return (
      <div className="bank-pane is-docked">
        <div className="bank-paper-head">
          <Button type="link" onClick={() => setPaper(undefined)}>
            ← 试卷列表
          </Button>
          <strong title={paper.detail.paper.title}>{paper.detail.paper.title}</strong>
          <span className="bank-paper-meta">
            {paper.detail.paper.questions} 题
            {paper.detail.paper.score_total ? ` · ${paper.detail.paper.score_total} 分` : ""}
          </span>
        </div>
        <QuestionPage
          key={`${page.section.id}:${page.questions[0]?.id}`}
          page={page}
          results={results}
          vision={vision}
          onSubmit={onSubmit}
          onReset={onReset}
          onAsk={onAsk}
          onPractice={onPractice}
          onBookmark={onBookmark}
          marks={marks}
          onMark={onMark}
          onPrev={paper.at > 0 ? () => go(paper.at - 1) : undefined}
          onNext={paper.at < pages.length - 1 ? () => go(paper.at + 1) : undefined}
          onBoard={
            onBoard && (() => onBoard(paper.detail.paper.id, `${paper.detail.paper.title} · 草稿`))
          }
          active={active}
          enter={enter}
        />
        <NumberStrip
          label="题号"
          sheetTitle={`${paper.detail.paper.title} · 全部题号`}
          progress={`${doneCount} / ${pages.length}`}
          chipClass="bank-number"
          items={pages.map((item, index) => {
            const kinds = item.questions.map((question) => marks?.[question.id]);
            const number = item.questions[0].number;
            return {
              // 非成组题一题一页，同一 section 会重复；用题号一起做 key。
              key: `${item.section.id}:${item.questions[0]?.id}`,
              label: number,
              aria: `跳到第 ${number} 题${kinds.includes("unsure") ? "（不确定）" : kinds.includes("star") ? "（已收藏）" : ""}`,
              current: index === paper.at,
              state: pageMark(
                item.questions.every((question) => results[question.id]),
                kinds,
              ),
            };
          })}
          onSelect={go}
        />
      </div>
    );
  }

  return (
    <div className="bank-pane">
      {notice && <Alert type="info" showIcon title={notice} />}
      {failed && (
        <Alert
          type="warning"
          showIcon
          title="题库读不出来，确认后端已导入真题。"
          action={
            <Button
              size="small"
              onClick={() => {
                setFailed(false);
                setReloadKey((value) => value + 1);
              }}
            >
              重试
            </Button>
          }
        />
      )}
      {!papers && !failed && (
        <SkeletonGroup label="正在读取试卷列表">
          {SUBJECTS.map((item) => (
            <div key={item.id} className="skeleton-row">
              <Skeleton width={56} height={16} />
              <div className="bank-paper-years">
                {[0, 1, 2, 3, 4].map((index) => (
                  <Skeleton key={index} width={64} height={44} shape="block" />
                ))}
              </div>
            </div>
          ))}
        </SkeletonGroup>
      )}
      {papers?.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="题库里还没有导入试卷" />}
      {(papers ?? []).length > 0 &&
        SUBJECTS.map((item) => {
          const list = (papers ?? []).filter((entry) => entry.subject === item.id);
          if (list.length === 0) return null;
          return (
            <section key={item.id} className="bank-paper-group" aria-busy={busy || undefined}>
              <h4>{item.label}</h4>
              <div className="bank-paper-years">
                {list.map((entry) => (
                  <Button
                    key={entry.id}
                    loading={opening === entry.id}
                    onClick={() => void open(entry.id)}
                    disabled={busy}
                  >
                    {entry.year}
                  </Button>
                ))}
              </div>
            </section>
          );
        })}
    </div>
  );
}
