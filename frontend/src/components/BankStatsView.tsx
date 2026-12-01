import { Alert, Segmented, Spin } from "antd";
import { Fragment, useEffect, useState } from "react";

import { type Subject, SUBJECTS, kindLabel } from "../lib/bank";
import {
  type BankStats,
  type HeatRow,
  type StatGroup,
  MIN_PAPERS,
  fetchHeatmap,
  fetchStats,
  sampleLabel,
  sampleOf,
} from "../lib/bankStats";

interface Loaded {
  year: BankStats;
  kind: BankStats;
  tag: BankStats;
  answer: BankStats;
  heat: HeatRow[];
}

const ANSWER_LETTERS = new Set(["A", "B", "C", "D"]);

function Bar({ label, value, max, note }: { label: string; value: number; max: number; note: string }) {
  const percent = max === 0 ? 0 : Math.round((value / max) * 100);
  return (
    <div className="bank-bar">
      <span className="bank-bar-label">{label}</span>
      <span className="bank-bar-track">
        <span className="bank-bar-fill" style={{ width: `${percent}%` }} />
      </span>
      <span className="bank-bar-value">{note}</span>
    </div>
  );
}

function Heat({ rows, years }: { rows: HeatRow[]; years: number[] }) {
  const max = Math.max(1, ...rows.flatMap((row) => years.map((year) => row.byYear[year] ?? 0)));
  return (
    <div
      className="bank-heat"
      style={{ gridTemplateColumns: `minmax(88px, 1.4fr) repeat(${years.length}, minmax(0, 1fr))` }}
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
              <span key={year} className={`bank-heat-cell level-${level}`} title={`${row.topic} · ${year}：${count} 题`}>
                {count > 0 ? count : ""}
              </span>
            );
          })}
        </Fragment>
      ))}
    </div>
  );
}

/** 命题规律：只描述题库里有什么、参考答案怎么分布，不预测下一次考试。 */
export function BankStatsView() {
  const [subject, setSubject] = useState<Subject>("politics");
  const [data, setData] = useState<Loaded>();
  const [failed, setFailed] = useState(false);

  // 换科目立刻清掉旧图，免得一两秒里看着像新科目的数字。
  function changeSubject(value: Subject) {
    setSubject(value);
    setData(undefined);
    setFailed(false);
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const [year, kind, tag, answer] = await Promise.all([
          fetchStats(subject, "year", controller.signal),
          fetchStats(subject, "kind", controller.signal),
          fetchStats(subject, "tag", controller.signal),
          fetchStats(subject, "answer", controller.signal),
        ]);
        const heat = await fetchHeatmap(subject, tag.groups, controller.signal);
        if (controller.signal.aborted) return;
        setData({ year, kind, tag, answer, heat });
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => controller.abort();
  }, [subject]);

  const sample = data ? sampleOf(data.year, subject) : undefined;
  const years = data
    ? data.year.groups
        .map((group) => Number(group.key))
        .filter((year) => Number.isFinite(year))
        .sort((a, b) => a - b)
    : [];
  const answers = data ? data.answer.groups.filter((group) => ANSWER_LETTERS.has(group.key)) : [];
  const answerTotal = answers.reduce((sum, group) => sum + group.questions, 0);
  const maxYear = Math.max(1, ...(data?.year.groups.map((group) => group.questions) ?? [1]));
  const maxKind = Math.max(1, ...(data?.kind.groups.map((group) => group.questions) ?? [1]));

  return (
    <div className="bank-stats">
      <Segmented
        block
        value={subject}
        onChange={(value) => changeSubject(value as Subject)}
        options={SUBJECTS.map((item) => ({ label: item.label, value: item.id }))}
      />
      {failed && <Alert type="warning" showIcon title="规律读不出来，确认后端已导入真题。" />}
      {!data && !failed && <Spin className="learning-loading" />}
      {data && sample && (
        <>
          <p className="bank-sample">样本：{sampleLabel(sample)}</p>
          {sample.papers < MIN_PAPERS && (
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
                label={kindLabel(subject, group.key)}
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
              <p className="bank-note">这个科目没有可统计的选择题答案。</p>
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
        </>
      )}
    </div>
  );
}
