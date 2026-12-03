import { Button } from "antd";
import { useEffect, useState } from "react";

import {
  type Analysis,
  type Insights,
  accuracyOf,
  fetchAnalysis,
  fetchInsights,
  formatDuration,
  generateAnalysis,
} from "../../lib/insights";
import { weeklyReview } from "../../lib/wrap";
import { Skeleton, SkeletonGroup } from "../Loading";
import { Markdown } from "../Markdown";
import { SettingsSection } from "../settings/Rows";

function Bars({ insights }: { insights: Insights }) {
  const max = Math.max(1, ...insights.days.map((day) => day.attempts));
  return (
    <div
      className="insight-bars"
      role="img"
      aria-label={`最近 30 天做了 ${insights.attempts_30d} 题，答对 ${insights.correct_30d} 题`}
    >
      {insights.days.map((day) => (
        <span
          key={day.date}
          className="insight-column"
          title={`${day.date}：${day.attempts} 题，答对 ${day.correct} 题`}
        >
          <span
            className="insight-bar insight-bar-wrong"
            style={{ height: `${((day.attempts - day.correct) / max) * 100}%` }}
          />
          <span className="insight-bar" style={{ height: `${(day.correct / max) * 100}%` }} />
        </span>
      ))}
    </div>
  );
}

function Stats({ insights }: { insights: Insights }) {
  const accuracy = accuracyOf(insights.correct_30d, insights.attempts_30d);
  return (
    <div className="insight-stats">
      <div>
        <strong>{insights.streak_days}</strong>
        <span>连续天数</span>
      </div>
      <div>
        <strong>{insights.active_days}/30</strong>
        <span>做题天数</span>
      </div>
      <div>
        <strong>{accuracy === null ? "—" : `${accuracy}%`}</strong>
        <span>30 天正确率</span>
      </div>
      <div>
        <strong>{formatDuration(insights.avg_elapsed_ms)}</strong>
        <span>平均用时</span>
      </div>
      <div>
        <strong>{insights.mistakes_open}</strong>
        <span>未攻克错题</span>
      </div>
    </div>
  );
}

function ConceptRank({
  title,
  rows,
}: {
  title: string;
  rows: { concept: string; value: string }[];
}) {
  if (rows.length === 0) return null;
  return (
    <div>
      <h4 className="settings-group-title">{title}</h4>
      <div className="settings-group">
        {rows.map((row) => (
          <div key={row.concept} className="settings-row">
            <span className="settings-label">{row.concept}</span>
            <span className="settings-value">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** 「学习分析」：最近 30 天的数字，加上 AI 写的一段分析。 */
export function LearningAnalysis({ surveyUpdatedAt }: { surveyUpdatedAt?: string | null }) {
  const [insights, setInsights] = useState<Insights | null>();
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([fetchInsights(controller.signal), fetchAnalysis(controller.signal)]).then(
      ([found, latest]) => {
        if (controller.signal.aborted) return;
        setInsights(found ?? null);
        setAnalysis(latest ?? null);
        setFailed(false);
        setLoading(false);
      },
      () => {
        if (controller.signal.aborted) return;
        setFailed(true);
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [attempt]);

  function retry() {
    setLoading(true);
    setFailed(false);
    setInsights(null);
    setAttempt((value) => value + 1);
  }

  async function ask() {
    setAsking(true);
    setError(undefined);
    try {
      setAnalysis(await generateAnalysis());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "分析失败");
    } finally {
      setAsking(false);
    }
  }

  const updated = surveyUpdatedAt ? Date.parse(surveyUpdatedAt) : Number.NaN;
  // 问卷改过而分析还是旧的：提醒重新分析一次，但不替用户自动跑。
  const stale =
    Number.isFinite(updated) && (!analysis || updated > Date.parse(analysis.created_at));
  const week = insights ? weeklyReview(insights) : null;

  return (
    <SettingsSection title="学习分析">
      {loading && (
        <SkeletonGroup label="正在读取学习数据" className="analysis-skeleton">
          <Skeleton width="46%" height={12} />
          <Skeleton width="100%" height={72} shape="block" />
          <Skeleton width="64%" height={14} />
        </SkeletonGroup>
      )}
      {!loading && failed && (
        <>
          <p className="settings-footnote">读不到学习数据，确认后端连着再回来看看。</p>
          <div className="analysis-actions">
            <Button size="small" onClick={retry}>
              重试
            </Button>
          </div>
        </>
      )}
      {!loading && !failed && insights === null && (
        <p className="settings-footnote">这个后端还没有学习分析接口，升级后端后就能看到。</p>
      )}
      {insights && (
        <>
          {insights.attempts_30d === 0 ? (
            <p className="settings-footnote">最近 30 天还没有做题记录，做几道题这里就有趋势。</p>
          ) : (
            <>
              <Bars insights={insights} />
              <Stats insights={insights} />
              {week && <p className="settings-footnote">{week.summary}</p>}
              <div className="insight-lists">
                <ConceptRank
                  title="最薄弱"
                  rows={insights.weakest.map((item) => ({
                    concept: item.concept,
                    value: `${accuracyOf(item.correct, item.attempts)}% · ${item.attempts} 题`,
                  }))}
                />
                <ConceptRank
                  title="最花时间"
                  rows={insights.slowest.map((item) => ({
                    concept: item.concept,
                    value: formatDuration(item.avg_elapsed_ms),
                  }))}
                />
              </div>
            </>
          )}
          <div className="analysis-actions">
            <Button type="primary" loading={asking} onClick={() => void ask()}>
              {analysis ? "重新分析" : "让 AI 分析一下我"}
            </Button>
            <span className="settings-footnote">
              {stale
                ? "问卷有更新，建议重新分析一次。"
                : "半分钟左右；会看你的画像、笔记和做题记录。"}
            </span>
          </div>
        </>
      )}
      {error && <p className="settings-error">{error}</p>}
      {analysis && (
        <div className="settings-group analysis-card">
          <div className="analysis-text">
            <Markdown final>{analysis.text}</Markdown>
          </div>
          <p className="settings-footnote">
            生成于 {new Date(analysis.created_at).toLocaleString("zh-CN", { hour12: false })}
          </p>
        </div>
      )}
    </SettingsSection>
  );
}
