import { Alert, Button, Segmented } from "antd";
import { Fragment, useEffect, useState } from "react";
import "../styles/bank-stats.css";

import { type Subject, SUBJECTS, kindLabel } from "../lib/bank";
import {
  type HeatRow,
  type StatGroup,
  type StatsBundle,
  MIN_PAPERS,
  loadStatsBundle,
  sampleLabel,
  sampleOf,
} from "../lib/bankStats";
import { type RangeSelection, ALL_YEARS, selectionLabel } from "../lib/statsRange";
import { LoadingCover, Skeleton, SkeletonGroup } from "./Loading";
import { StatsRangePicker } from "./StatsRangePicker";

interface Loaded {
  subject: Subject;
  key: string;
  bundle: StatsBundle;
}

const ANSWER_LETTERS = new Set(["A", "B", "C", "D"]);

const keyOf = (subject: Subject, selection: RangeSelection) => `${subject}:${JSON.stringify(selection)}`;

/** 横条：填充是整条宽度、靠 transform 往左缩进，这样只动 transform，右端的圆角也不会被压扁。 */
function Bar({ label, value, max, note }: { label: string; value: number; max: number; note: string }) {
  const ratio = max === 0 ? 0 : value / max;
  return (
    <div className="bank-bar">
      <span className="bank-bar-label" title={label}>
        {label}
      </span>
      <span className="bank-bar-track">
        <span className="bank-bar-fill" style={{ transform: `translateX(${(ratio - 1) * 100}%)` }} />
      </span>
      <span className="bank-bar-value">{note}</span>
    </div>
  );
}

function Heat({ rows, years }: { rows: HeatRow[]; years: number[] }) {
  const max = Math.max(1, ...rows.flatMap((row) => years.map((year) => row.byYear[year] ?? 0)));
  return (
    <div className="bank-heat-scroll">
      <div
        className="bank-heat"
        style={{
          gridTemplateColumns: `minmax(88px, 1.4fr) repeat(${years.length}, minmax(28px, 1fr))`,
          minWidth: `${88 + years.length * 32}px`,
        }}
      >
        <span className="bank-heat-head" />
        {years.map((year) => (
          <span key={year} className="bank-heat-head">
            {String(year).slice(2)}
          </span>
        ))}
        {rows.map((row) => (
          <Fragment key={row.topic}>
            <span className="bank-heat-topic" title={row.topic}>
              {row.topic}
            </span>
            {years.map((year) => {
              const count = row.byYear[year] ?? 0;
              const level = count === 0 ? 0 : Math.min(4, Math.ceil((count / max) * 4));
              return (
                <span
                  key={year}
                  role="img"
                  aria-label={`${row.topic} · ${year} 年：${count} 题`}
                  className={`bank-heat-cell level-${level}`}
                  title={`${row.topic} · ${year}：${count} 题`}
                >
                  {count > 0 ? count : ""}
                </span>
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

function StatsSkeleton() {
  return (
    <SkeletonGroup label="正在统计">
      <Skeleton width="60%" height={16} />
      {[0, 1, 2].map((block) => (
        <div key={block} className="skeleton-row">
          <Skeleton width={96} height={16} />
          {[0, 1, 2, 3].map((row) => (
            <Skeleton key={row} height={12} shape="pill" />
          ))}
        </div>
      ))}
    </SkeletonGroup>
  );
}

/** 命题规律：只描述题库里有什么、参考答案怎么分布，不预测下一次考试。 */
export function BankStatsView() {
  const [subject, setSubject] = useState<Subject>("politics");
  /** 学生选的是「意图」；换科目时保留，落成起止年份由各科自己的年份决定。 */
  const [selection, setSelection] = useState<RangeSelection>(ALL_YEARS);
  const [loaded, setLoaded] = useState<Loaded>();
  const [failedKey, setFailedKey] = useState<string>();
  const [reload, setReload] = useState(0);
  const key = keyOf(subject, selection);
  const failed = failedKey === key;

  useEffect(() => {
    const controller = new AbortController();
    void loadStatsBundle(subject, selection, controller.signal).then(
      (bundle) => {
        if (!controller.signal.aborted) setLoaded({ subject, key: keyOf(subject, selection), bundle });
      },
      () => {
        if (!controller.signal.aborted) setFailedKey(keyOf(subject, selection));
      },
    );
    return () => controller.abort();
  }, [subject, selection, reload]);

  // 换科目或范围时旧内容留着、盖一层转圈，不把整块清空再闪出来。
  const data = loaded?.bundle;
  const loading = !failed && loaded?.key !== key;
  const shownSubject = loaded?.subject ?? subject;
  const years = data
    ? data.year.groups
        .map((group) => Number(group.key))
        .filter((year) => Number.isFinite(year))
        .sort((a, b) => a - b)
    : [];
  const sample = data ? sampleOf(data.year, shownSubject, years) : undefined;
  const answers = data ? data.answer.groups.filter((group) => ANSWER_LETTERS.has(group.key)) : [];
  const answerTotal = answers.reduce((sum, group) => sum + group.questions, 0);
  const maxYear = Math.max(1, ...(data?.year.groups.map((group) => group.questions) ?? [1]));
  const maxKind = Math.max(1, ...(data?.kind.groups.map((group) => group.questions) ?? [1]));
  const scoped = selection.mode !== "all";

  return (
    <div className="bank-stats">
      <Segmented
        block
        value={subject}
        onChange={(value) => setSubject(value as Subject)}
        options={SUBJECTS.map((item) => ({ label: item.label, value: item.id }))}
      />
      <StatsRangePicker selection={selection} years={data?.years ?? []} onChange={setSelection} />
      {failed && (
        <Alert
          type="warning"
          showIcon
          title="规律读不出来，确认后端已导入真题。"
          action={
            <Button
              size="small"
              onClick={() => {
                setFailedKey(undefined);
                setReload((value) => value + 1);
              }}
            >
              重试
            </Button>
          }
        />
      )}
      {!data && !failed && <StatsSkeleton />}
      {data && sample && (
        <div className="bank-stats-body" aria-busy={loading || undefined}>
          <p className="bank-sample" role="status">
            样本{scoped ? `（${selectionLabel(selection)}）` : ""}：{sampleLabel(sample)}
          </p>
          {sample.papers === 0 && <Alert type="info" showIcon title="这个年份范围里这一科没有试卷，换一段年份看看。" />}
          {sample.papers > 0 && sample.papers < MIN_PAPERS && (
            <Alert type="info" showIcon title="样本不足，下面的分布只作描述，不能当规律。" />
          )}

          <section className="bank-stat-block">
            <h4>年份覆盖</h4>
            {data.year.groups.map((group) => (
              <Bar key={group.key} label={group.key} value={group.questions} max={maxYear} note={`${group.questions} 题`} />
            ))}
          </section>

          <section className="bank-stat-block">
            <h4>题型与分值</h4>
            {data.kind.groups.map((group: StatGroup) => (
              <Bar
                key={group.key}
                label={kindLabel(shownSubject, group.key)}
                value={group.questions}
                max={maxKind}
                note={`${group.questions} 题 · ${Math.round(group.score * 10) / 10} 分`}
              />
            ))}
          </section>

          <section className="bank-stat-block">
            <h4>考点 × 年份</h4>
            {data.heat.length === 0 ? (
              <p className="bank-note">没有可分年的考点（题的标签太少）。</p>
            ) : (
              <>
                <Heat rows={data.heat} years={years} />
                <p className="bank-note">颜色越深表示这一年这个考点出得越多；同一个考点每年都可能考。</p>
              </>
            )}
          </section>

          <section className="bank-stat-block">
            <h4>选择题答案分布</h4>
            {answers.length === 0 ? (
              <p className="bank-note">这个范围里没有可统计的选择题答案。</p>
            ) : (
              answers.map((group) => (
                <Bar
                  key={group.key}
                  label={group.key}
                  value={group.questions}
                  max={answerTotal}
                  note={`${group.questions} 题 · ${Math.round((group.questions / answerTotal) * 100)}%`}
                />
              ))
            )}
            <p className="bank-note">
              答案是各来源整理的参考答案，不是官方公布；这里只描述历史分布，猜不出下次考什么。
            </p>
          </section>
          {loading && <LoadingCover />}
        </div>
      )}
    </div>
  );
}
