import { StudyPanel } from "./StudyPanel";
import { type DrillFocus, type DrillSeed, drillFocus, recommendDrill } from "../lib/drills";
import { RightOutlined } from "@ant-design/icons";
import { Alert, App as AntApp, Button, Empty, Progress, Tabs } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  type Concept,
  type LearningTab,
  type LearningView,
  accuracyPercent,
  deleteConcept,
  dueLabel,
  dueTotal,
  fetchLearning,
} from "../lib/learning";
import { useDrawerTabScroll } from "../hooks/useDrawerTabScroll";
import { type MistakeList, fetchMistakes } from "../lib/mistakes";
import { type PlanView as PlanData, fetchPlan, todayOpenCount } from "../lib/plan";
import { DeleteButton } from "./LearningControls";
import { LoadingBlock } from "./Loading";
import { MistakeReview } from "./MistakeReview";
import { PlanView } from "./PlanView";

interface LearningPanelProps {
  open: boolean;
  /** 当前页签；从个人资料点"错题本"直接落到错题本。 */
  tab: LearningTab;
  onTabChange: (tab: LearningTab) => void;
  onClose: () => void;
  /** 未提供短练入口时沿用对话复习。 */
  onReview: (dueNames: string[]) => void;
  onPractice?: (seed: DrillSeed) => void;
  /** 带着这句话开一个新对话并直接发送。 */
  onAsk: (text: string) => void;
  /** 学情页签里那一行"AI 了解到的你"：去个人资料看、改。 */
  onOpenProfile: () => void;
  /** 主观题错题的「再批一次」：打开题库里这道题的批改页。 */
  onRegrade?: (questionId: string, text: string) => void;
  /** 面板里改了东西（删了知识点、计划），外面的摘要要跟着刷新。 */
  onChanged: () => void;
  /** AI 建议打开计划里的某一天：滚到那一项。 */
  focusDate?: string;
  onFocusUsed?: () => void;
}

/** 每组先露出这么多个知识点，长列表不一页堆到底。 */
const GROUP_PREVIEW = 5;

function ConceptRow({
  concept,
  onDelete,
  onPractice,
}: {
  concept: Concept;
  onDelete: (name: string) => void;
  onPractice?: LearningPanelProps["onPractice"];
}) {
  const percent = accuracyPercent(concept);
  const status = concept.attempts === 0 ? "尚未作答"
    : concept.streak === 0 ? "上次答错"
    : concept.attempts < 3 ? `已答对 ${concept.correct} 次`
    : concept.retrievability >= 0.995 ? `连续答对 ${concept.streak} 次`
    : `预计回忆率 ${Math.round(concept.retrievability * 100)}%`;
  return (
    <li className="concept-row">
      <div className="concept-main">
        <span className="concept-name">{concept.display}</span>
        <span className="concept-meta">
          {status} · {dueLabel(concept.due_at)}
        </span>
        {concept.attempts > 0 && <Progress
          percent={percent}
          size="small"
          format={() => `${concept.correct}/${concept.attempts}`}
          status={percent < 60 ? "exception" : "normal"}
        />}
      </div>
      {onPractice && <Button type="link" aria-label={`短练：${concept.display}`}
        onClick={() => onPractice({ topic: concept.display, source: "学情中的知识点" })}>短练</Button>}
      <DeleteButton
        label={`删除知识点：${concept.display}`}
        title="删除这个知识点？"
        onConfirm={() => onDelete(concept.name)}
      />
    </li>
  );
}

function ConceptGroup({
  title,
  items,
  onDelete,
  onPractice,
}: {
  title: string;
  items: Concept[];
  onDelete: (name: string) => void;
  onPractice?: LearningPanelProps["onPractice"];
}) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const shown = expanded ? items : items.slice(0, GROUP_PREVIEW);
  return (
    <div className="concept-group">
      <h4 className="learning-subhead">{title}</h4>
      <ul className="learner-list">
        {shown.map((concept) => (
          <ConceptRow key={concept.name} concept={concept} onDelete={onDelete} onPractice={onPractice} />
        ))}
      </ul>
      {items.length > GROUP_PREVIEW && (
        <Button
          type="link"
          className="concept-more"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "收起" : `查看全部 ${items.length} 个`}
        </Button>
      )}
    </div>
  );
}

/** 一个知识点只出现在最靠前的一组里：薄弱 > 到期 > 最近。 */
function groupConcepts(view: LearningView) {
  const seen = new Set<string>();
  const fresh = (items: Concept[]) => {
    const result = items.filter((concept) => !seen.has(concept.name));
    result.forEach((concept) => seen.add(concept.name));
    return result;
  };
  return { weak: fresh(view.weak), due: fresh(view.due), recent: fresh(view.recent) };
}

function Overview({ view }: { view: LearningView }) {
  const { stats, exam_days_left: examDays } = view;
  const percent = accuracyPercent(stats);
  return (
    <>
      {examDays !== null && examDays >= 0 && (
        <p className="exam-countdown">距考试还有 {examDays} 天</p>
      )}
      <div className="learning-stats">
        <div>
          <strong>{stats.attempts === 0 ? "—" : `${percent}%`}</strong>
          <span>作答正确率</span>
        </div>
        <div>
          <strong>{stats.concepts}</strong>
          <span>知识点</span>
        </div>
        <div>
          <strong>{dueTotal(view)}</strong>
          <span>到期复习</span>
        </div>
      </div>
    </>
  );
}

function PracticeFocus({ onPractice }: { onPractice: NonNullable<LearningPanelProps["onPractice"]> }) {
  const [focus, setFocus] = useState<DrillFocus>();
  useEffect(() => {
    const request = new AbortController();
    void drillFocus(request.signal).then((result) => {
      if (!request.signal.aborted) setFocus(result);
    }).catch(() => { /* 旧后端没有短练摘要，不影响学情 */ });
    return () => request.abort();
  }, []);
  const resume = focus?.resume;
  if (!resume && !focus?.retry?.length) return null;
  return <section className="practice-focus" aria-label="短练建议">
    {resume && <button type="button" onClick={() => onPractice({ resumeId: resume.id, topic: resume.topic })}>
      <span><strong>继续{resume.demo ? "示例" : "短练"} · {resume.topic}</strong>
        <small>第 {resume.number} / 2 题 · {resume.reflect ? "已作答，接着复盘" : "待作答"}</small>
      </span><RightOutlined />
    </button>}
    {focus?.retry.map(({ topic, reason }) => (
      <button type="button" key={topic} onClick={() => onPractice({ topic, source: `上次${reason}，换题检验` })}>
        <span><strong>{topic}</strong><small>上次{reason}，换一道题再验证</small></span><RightOutlined />
      </button>
    ))}
  </section>;
}

export function LearningPanel({
  open,
  tab,
  onTabChange,
  onClose,
  onReview,
  onPractice,
  onAsk,
  onOpenProfile,
  onRegrade,
  onChanged,
  focusDate,
  onFocusUsed,
}: LearningPanelProps) {
  const { message } = AntApp.useApp();
  const [data, setData] = useState<{
    view: LearningView;
    mistakes: MistakeList;
    plan: PlanData;
  }>();
  const [failed, setFailed] = useState(false);
  const controller = useRef<AbortController>(undefined);
  const { anchor, remember } = useDrawerTabScroll(tab, open && data !== undefined);

  const reload = useCallback(() => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    return Promise.all([
      fetchLearning(current.signal),
      fetchMistakes(current.signal),
      fetchPlan(current.signal),
    ]).then(
      ([view, mistakes, plan]) => {
        if (current.signal.aborted) return;
        setData({ view, mistakes, plan });
        setFailed(false);
      },
      () => {
        if (!current.signal.aborted) setFailed(true);
      },
    );
  }, []);

  useEffect(() => {
    if (!open) return;
    void reload();
    return () => controller.current?.abort();
  }, [open, reload]);

  const change = useCallback(
    async (action: () => Promise<unknown>) => {
      try {
        await action();
      } catch (error) {
        void message.error(error instanceof Error ? error.message : "操作失败");
      }
      // 失败也刷新：可能是别处已经删掉了，界面要和后端一致。
      await reload();
      onChanged();
    },
    [message, reload, onChanged],
  );

  const view = data?.view;
  const groups = view && groupConcepts(view);
  const dueNames = view?.due.map((concept) => concept.display) ?? [];
  const dueCount = view ? dueTotal(view) : 0;
  const openToday = data ? todayOpenCount(data.plan.items, data.plan.today) : 0;
  const removeConcept = (name: string) => void change(() => deleteConcept(name));

  return (
    <StudyPanel
      open={open}
      onClose={onClose}
      title="我的学习"
      className="learning-drawer"
      extra={
        <Button type="primary" disabled={!data} onClick={() => {
          if (data && onPractice) onPractice(recommendDrill(data.view, data.mistakes, data.plan));
          else onReview(dueNames);
        }}>
          {dueCount ? `开始复习 (${dueCount})` : "AI 短练"}
        </Button>
      }
    >
      {!view || !groups ? (
        failed ? (
          <Alert
            type="error"
            showIcon
            title="无法读取学习数据，请确认后端已启动并开启了记忆功能。"
            action={
              <Button
                size="small"
                onClick={() => {
                  setFailed(false);
                  void reload();
                }}
              >
                重试
              </Button>
            }
          />
        ) : (
          <LoadingBlock className="learning-loading" />
        )
      ) : (
        <>
          {failed && (
            <Alert
              type="warning"
              showIcon
              title="刷新失败，显示的是上一次的数据。"
              action={
                <Button size="small" onClick={() => void reload()}>
                  重试
                </Button>
              }
            />
          )}
          <div ref={anchor} />
          <Tabs
            activeKey={tab}
            onChange={(key) => {
              remember();
              onTabChange(key as LearningTab);
            }}
            items={[
              {
                key: "learning",
                label: "学情",
                children: (
                  <>
                    {open && tab === "learning" && onPractice && <PracticeFocus onPractice={onPractice} />}
                    {view.stats.concepts === 0 ? (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="做几道题，这里就会出现你的掌握情况"
                      />
                    ) : (
                      <section className="learning-section">
                        <Overview view={view} />
                        <ConceptGroup title="薄弱" items={groups.weak} onDelete={removeConcept} onPractice={onPractice} />
                        <ConceptGroup title="到期" items={groups.due} onDelete={removeConcept} onPractice={onPractice} />
                        <ConceptGroup title="最近" items={groups.recent} onDelete={removeConcept} onPractice={onPractice} />
                      </section>
                    )}
                    <button type="button" className="learning-profile-link" onClick={onOpenProfile}>
                      <span>AI 了解到的你</span>
                      <span className="learning-profile-link-hint">去看、去改</span>
                      <RightOutlined />
                    </button>
                  </>
                ),
              },
              {
                key: "mistakes",
                label: `错题本${data.mistakes.open_total > 0 ? ` (${data.mistakes.open_total})` : ""}`,
                children: (
                  <MistakeReview
                    onPractice={onPractice}
                    mistakes={data.mistakes.mistakes}
                    change={change}
                    onAsk={onAsk}
                    onRegrade={onRegrade}
                  />
                ),
              },
              {
                key: "plan",
                label: `计划${openToday > 0 ? ` (${openToday})` : ""}`,
                children: (
                  <PlanView
                    plan={data.plan}
                    change={change}
                    onAsk={onAsk}
                    focusDate={focusDate}
                    onFocusUsed={onFocusUsed}
                  />
                ),
              },
            ]}
          />
        </>
      )}
    </StudyPanel>
  );
}
