import { DownOutlined, UpOutlined } from "@ant-design/icons";
import { Button, Checkbox, Empty, Input, Segmented } from "antd";
import { useEffect, useRef, useState } from "react";

import {
  PLAN_TEXT_MAX,
  PROGRESS_STEP,
  type PlanItem,
  type PlanScope,
  type PlanView as PlanData,
  REPLAN_PROMPT,
  addPlanItem,
  daysLeftInMonth,
  deletePlanItem,
  dueToday,
  groupPlan,
  monthProgress,
  progressOf,
  stepProgress,
  updatePlanItem,
} from "../lib/plan";
import { PLAN_PROMPT } from "../lib/learning";
import { DeleteButton, InlineEdit } from "./LearningControls";

interface PlanViewProps {
  plan: PlanData;
  change: (action: () => Promise<unknown>) => Promise<void>;
  onAsk: (text: string) => void;
  /** AI 建议打开的某一天：滚到那一项并闪一下。 */
  focusDate?: string;
  onFocusUsed?: () => void;
}

interface GroupProps {
  title: string;
  items: PlanItem[];
  today: string;
  /** 日计划显示 M-D；月计划显示所属月份。 */
  showDate?: boolean;
  change: PlanViewProps["change"];
}

function ProgressControl({ item, change }: { item: PlanItem; change: PlanViewProps["change"] }) {
  const progress = progressOf(item);
  /**
   * 更新要走一次接口 + 重新取计划，回来之前再点还是按旧的 progress 算，
   * 会连着发两个只差一步的 PATCH；用 ref 挡住同一行还没走完的点击。
   */
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  async function step(delta: number) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await change(() => updatePlanItem(item.id, { progress: stepProgress(progress, delta) }));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="plan-progress" aria-busy={busy || undefined}>
      <Button
        type="text"
        size="small"
        className="plan-step"
        aria-label={`降低进度：${item.text}`}
        disabled={busy || progress <= 0}
        onClick={() => void step(-PROGRESS_STEP)}
      >
        −
      </Button>
      <div
        className="plan-progress-bar"
        role="progressbar"
        aria-label={`进度：${item.text}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
        data-full={progress === 100}
      >
        <span style={{ transform: `scaleX(${progress / 100})` }} />
      </div>
      <span className="plan-progress-value">{progress}%</span>
      <Button
        type="text"
        size="small"
        className="plan-step"
        aria-label={`提高进度：${item.text}`}
        disabled={busy || progress >= 100}
        onClick={() => void step(PROGRESS_STEP)}
      >
        +
      </Button>
    </div>
  );
}

/** AI 写的评价和建议：有才显示，默认收起，长列表才不会太重。 */
function PlanNotes({ item }: { item: PlanItem }) {
  const [open, setOpen] = useState(false);
  const bodyId = `plan-notes-${item.id}`;
  if (!item.evaluation && !item.suggestion) return null;
  return (
    <div className="plan-notes">
      <Button
        type="text"
        size="small"
        className="plan-notes-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        aria-label={`AI 评价：${item.text}`}
        onClick={() => setOpen(!open)}
      >
        AI 评价
        {open ? <UpOutlined /> : <DownOutlined />}
      </Button>
      {open && (
        <div className="plan-notes-body" id={bodyId}>
          {item.evaluation && (
            <p>
              <span className="plan-notes-label">评价</span>
              {item.evaluation}
            </p>
          )}
          {item.suggestion && (
            <p>
              <span className="plan-notes-label">建议</span>
              {item.suggestion}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

interface RowProps {
  item: PlanItem;
  today: string;
  showDate?: boolean;
  change: PlanViewProps["change"];
}

function PlanRow({ item, today, showDate, change }: RowProps) {
  const overdue = item.scope !== "month" && item.day < today && !item.done;
  /** 连点勾选框时 checked 还是旧值，第二次会再发一条同样的 PATCH。 */
  const checking = useRef(false);
  async function toggleDone(done: boolean) {
    if (checking.current) return;
    checking.current = true;
    try {
      await change(() => updatePlanItem(item.id, { done }));
    } finally {
      checking.current = false;
    }
  }

  return (
    <li className="plan-item" data-plan-day={item.day}>
      <div className="learner-row plan-row" data-done={item.done} data-scope={item.scope}>
        <Checkbox
          checked={item.done}
          aria-label={`完成：${item.text}`}
          onChange={(event) => void toggleDone(event.target.checked)}
        />
        {item.scope === "month" ? (
          <span className="plan-scope">{item.month ?? item.day.slice(0, 7)}</span>
        ) : (
          showDate && <span className="plan-day">{item.day.slice(5)}</span>
        )}
        {overdue && <span className="plan-overdue">逾期</span>}
        <InlineEdit
          value={item.text}
          placeholder=""
          maxLength={PLAN_TEXT_MAX}
          label={`计划：${item.text}`}
          onSave={(text) => text && void change(() => updatePlanItem(item.id, { text }))}
        />
        <DeleteButton
          label={`删除计划：${item.text}`}
          title="删除这一项？"
          onConfirm={() => void change(() => deletePlanItem(item.id))}
        />
      </div>
      {/* 进度另起一行：80 字的计划文字要占满宽度，挤在同一行会折成三行。 */}
      <div className="plan-controls">
        <ProgressControl item={item} change={change} />
      </div>
      <PlanNotes item={item} />
    </li>
  );
}

function PlanGroup({ title, items, today, showDate, change }: GroupProps) {
  if (items.length === 0) return null;
  return (
    <div className="concept-group">
      <h4 className="learning-subhead">{title}</h4>
      <ul className="learner-list">
        {items.map((item) => (
          <PlanRow
            key={item.id}
            item={item}
            today={today}
            showDate={showDate}
            change={change}
          />
        ))}
      </ul>
    </div>
  );
}

function AddItem({ today, change }: { today: string; change: PlanViewProps["change"] }) {
  const [scope, setScope] = useState<PlanScope>("day");
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [text, setText] = useState("");
  const monthReady = /^\d{4}-\d{2}$/.test(month);
  const ready = text.trim() && (scope === "day" ? Boolean(day) : monthReady);

  function add() {
    const trimmed = text.trim();
    if (!ready) return;
    setText("");
    void change(() =>
      scope === "day"
        ? addPlanItem(day, trimmed, "day")
        : addPlanItem(`${month}-01`, trimmed, "month"),
    );
  }

  return (
    <div className="note-add plan-add">
      <Segmented
        aria-label="计划类型"
        value={scope}
        onChange={(value) => setScope(value as PlanScope)}
        options={[
          { label: "今天", value: "day" },
          { label: "这个月", value: "month" },
        ]}
      />
      {scope === "day" ? (
        <Input
          type="date"
          aria-label="日期"
          className="plan-date"
          value={day}
          onChange={(event) => setDay(event.target.value)}
        />
      ) : (
        <Input
          type="month"
          aria-label="月份"
          className="plan-date"
          value={month}
          onChange={(event) => setMonth(event.target.value)}
        />
      )}
      <Input
        aria-label="新计划"
        value={text}
        maxLength={PLAN_TEXT_MAX}
        placeholder={scope === "day" ? "加一项今天要做的" : "加一条这个月的目标"}
        onChange={(event) => setText(event.target.value)}
        onPressEnter={add}
      />
      <Button onClick={add} disabled={!ready}>
        添加
      </Button>
    </div>
  );
}

/** 学习计划：今天（含逾期）、本月目标、接下来，学生和 AI 都能改。 */
export function PlanView({ plan, change, onAsk, focusDate, onFocusUsed }: PlanViewProps) {
  const { today, exam_days_left: examDays } = plan;
  const groups = groupPlan(plan.items, today);
  const todayItems = dueToday(plan.items, today);
  const monthAverage = monthProgress(plan.items, today);
  const monthLeft = daysLeftInMonth(today);
  const empty = plan.items.length === 0;
  const noDayItems = todayItems.length === 0 && groups.upcoming.length === 0;
  const behind = groups.overdue.some((item) => !item.done);

  useEffect(() => {
    if (!focusDate) return;
    const target = document.querySelector<HTMLElement>(
      `[data-plan-day="${CSS.escape(focusDate)}"]`,
    );
    target?.scrollIntoView({ block: "center" });
    target?.classList.add("plan-flash");
    onFocusUsed?.();
    const timer = window.setTimeout(() => target?.classList.remove("plan-flash"), 1600);
    return () => window.clearTimeout(timer);
  }, [focusDate, onFocusUsed]);

  return (
    <>
      {examDays !== null && examDays >= 0 ? (
        <p className="exam-countdown">距考试还有 {examDays} 天</p>
      ) : (
        <p className="learning-hint">在「学情」的画像里填上考试日期，这里会显示倒计时。</p>
      )}
      {empty ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有学习计划">
          <Button type="primary" onClick={() => onAsk(PLAN_PROMPT)}>
            让 AI 帮我制定计划
          </Button>
          <p className="learning-hint">
            可以让 AI 按你的目标和剩下的天数，排出今天做什么、这个月要完成什么。
          </p>
        </Empty>
      ) : (
        <>
          <div className="plan-actions">
            <Button onClick={() => onAsk(PLAN_PROMPT)}>让 AI 帮我制定计划</Button>
            {behind && (
              <Button className="plan-replan" onClick={() => onAsk(REPLAN_PROMPT)}>
                让 AI 重排
              </Button>
            )}
          </div>
          {groups.month.length > 0 && (
            <p className="learning-hint plan-month-hint">
              本月目标 {groups.month.length} 条 · 平均进度 {monthAverage ?? 0}% · 距月底还有{" "}
              {monthLeft} 天
            </p>
          )}
          {noDayItems && groups.month.length > 0 && (
            <p className="learning-hint">
              本月目标还没有拆到每天：可以让 AI 按这些目标排一下今天做什么。
            </p>
          )}
          <PlanGroup
            title="本月"
            items={groups.month}
            today={today}
            change={change}
          />
          <PlanGroup title="今天" items={todayItems} today={today} showDate change={change} />
          <PlanGroup
            title="接下来"
            items={groups.upcoming}
            today={today}
            showDate
            change={change}
          />
          <PlanGroup
            title="其他月份"
            items={groups.otherMonths}
            today={today}
            change={change}
          />
        </>
      )}
      <AddItem today={today} change={change} />
    </>
  );
}
