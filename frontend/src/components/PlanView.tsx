import { Button, Checkbox, Empty, Input } from "antd";
import { useState } from "react";

import {
  PLAN_TEXT_MAX,
  type PlanItem,
  type PlanView as PlanData,
  REPLAN_PROMPT,
  addPlanItem,
  deletePlanItem,
  groupPlan,
  updatePlanItem,
} from "../lib/plan";
import { PLAN_PROMPT } from "../lib/learning";
import { DeleteButton, InlineEdit } from "./LearningControls";

interface PlanViewProps {
  plan: PlanData;
  change: (action: () => Promise<unknown>) => Promise<void>;
  onAsk: (text: string) => void;
}

function PlanGroup({
  title,
  items,
  showDay,
  change,
}: {
  title: string;
  items: PlanItem[];
  showDay?: boolean;
  change: PlanViewProps["change"];
}) {
  if (items.length === 0) return null;
  return (
    <div className="concept-group">
      <h4 className="learning-subhead">{title}</h4>
      <ul className="learner-list">
        {items.map((item) => (
          <li key={item.id} className="learner-row plan-row" data-done={item.done}>
            <Checkbox
              checked={item.done}
              aria-label={`完成：${item.text}`}
              onChange={(event) => void change(() => updatePlanItem(item.id, { done: event.target.checked }))}
            />
            {showDay && <span className="plan-day">{item.day.slice(5)}</span>}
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
          </li>
        ))}
      </ul>
    </div>
  );
}

function AddItem({ today, change }: { today: string; change: PlanViewProps["change"] }) {
  const [day, setDay] = useState(today);
  const [text, setText] = useState("");

  function add() {
    const trimmed = text.trim();
    if (!trimmed || !day) return;
    setText("");
    void change(() => addPlanItem(day, trimmed));
  }

  return (
    <div className="note-add">
      <Input
        type="date"
        aria-label="日期"
        className="plan-date"
        value={day}
        onChange={(event) => setDay(event.target.value)}
      />
      <Input
        aria-label="新计划"
        value={text}
        maxLength={PLAN_TEXT_MAX}
        placeholder="加一项计划"
        onChange={(event) => setText(event.target.value)}
        onPressEnter={add}
      />
      <Button onClick={add} disabled={!text.trim() || !day}>
        添加
      </Button>
    </div>
  );
}

/** 学习计划：今天 / 已逾期 / 接下来三组，学生和 AI 都能改。 */
export function PlanView({ plan, change, onAsk }: PlanViewProps) {
  const { today, exam_days_left: examDays } = plan;
  const groups = groupPlan(plan.items, today);
  const empty = plan.items.length === 0;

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
        </Empty>
      ) : (
        <>
          {groups.overdue.length > 0 && (
            <Button className="plan-replan" onClick={() => onAsk(REPLAN_PROMPT)}>
              让 AI 重排
            </Button>
          )}
          <PlanGroup title="已逾期" items={groups.overdue} showDay change={change} />
          <PlanGroup title="今天" items={groups.today} change={change} />
          <PlanGroup title="接下来" items={groups.upcoming} showDay change={change} />
        </>
      )}
      <AddItem today={today} change={change} />
    </>
  );
}
