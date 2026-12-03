import { RightOutlined } from "@ant-design/icons";

import type { TodayPlan } from "../lib/plan";
import "../styles/today-plan.css";

interface TodayPlanCardProps {
  plan: TodayPlan;
  /** 点整张卡：去「我的学习 → 计划」。 */
  onOpen: () => void;
}

/** 欢迎页顶上的一张紧凑卡：今天做几项、完成几项，露出前两项的进度。 */
export function TodayPlanCard({ plan, onOpen }: TodayPlanCardProps) {
  const allDone = plan.total > 0 && plan.done === plan.total;
  return (
    <button type="button" className="today-plan" onClick={onOpen}>
      <span className="today-plan-head">
        <strong>今天的计划</strong>
        <span className="today-plan-count">
          {allDone ? `${plan.total} 项都完成了` : `${plan.total} 项，完成 ${plan.done} 项`}
          {plan.overdue > 0 && `，含 ${plan.overdue} 项逾期`}
        </span>
        <RightOutlined className="today-plan-chevron" aria-hidden />
      </span>
      {plan.items.map((item) => (
        <span key={item.id} className="today-plan-item">
          <span className={item.done ? "today-plan-text is-done" : "today-plan-text"}>{item.text}</span>
          <span
            className="today-plan-bar"
            role="progressbar"
            aria-label={`${item.text} 进度`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={item.progress}
          >
            <span style={{ transform: `scaleX(${item.progress / 100})` }} />
          </span>
        </span>
      ))}
    </button>
  );
}
