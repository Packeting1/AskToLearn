import { Alert, Button, Empty } from "antd";
import { useEffect, useState } from "react";

import {
  type Attempt,
  type BankPaper,
  type BankQuestion,
  type PaperDetail,
  SUBJECTS,
  fetchPaper,
  fetchPapers,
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
  onAsk?: (text: string) => void;
  onBookmark?: (text: string) => void;
}

/** 试卷页签：按科目列出每一年的整卷；打开后一页一题，底部题号条贴着窗口下沿。 */
export function BankPapers({ active, results, vision, onSubmit, onReset, onAsk, onBookmark }: Props) {
  const [papers, setPapers] = useState<BankPaper[]>();
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [paper, setPaper] = useState<{ detail: PaperDetail; at: number }>();
  const [enter, setEnter] = useState<"next" | "prev">();

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void fetchPapers(undefined, controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) setPapers(list);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [active]);

  async function open(id: string) {
    setBusy(true);
    setNotice(undefined);
    try {
      setEnter(undefined);
      setPaper({ detail: await fetchPaper(id), at: 0 });
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : "试卷打不开，检查后端是否已导入题库。");
    } finally {
      setBusy(false);
    }
  }

  function go(index: number) {
    if (!paper) return;
    setEnter(index > paper.at ? "next" : "prev");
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
          <strong>{paper.detail.paper.title}</strong>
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
          onBookmark={onBookmark}
          onPrev={paper.at > 0 ? () => go(paper.at - 1) : undefined}
          onNext={paper.at < pages.length - 1 ? () => go(paper.at + 1) : undefined}
          active={active}
          enter={enter}
        />
        <NumberStrip
          label="题号"
          sheetTitle={`${paper.detail.paper.title} · 全部题号`}
          progress={`${doneCount} / ${pages.length}`}
          chipClass="bank-number"
          items={pages.map((item, index) => ({
            key: item.section.id,
            label: item.questions[0].number,
            aria: `跳到第 ${item.questions[0].number} 题`,
            current: index === paper.at,
            state: item.questions.every((question) => results[question.id]) ? "is-done" : undefined,
          }))}
          onSelect={go}
        />
      </div>
    );
  }

  return (
    <div className="bank-pane">
      {notice && <Alert type="info" showIcon title={notice} />}
      {failed && <Alert type="warning" showIcon title="题库读不出来，确认后端已导入真题。" />}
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
                  <Button key={entry.id} onClick={() => void open(entry.id)} disabled={busy}>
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
