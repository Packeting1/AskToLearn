import { PlayCircleOutlined, CalendarOutlined } from "@ant-design/icons";
import { Button } from "antd";

import "../styles/today-brief.css";

export interface TeacherBrief {
  now: Date;
  /** 到期复习总数。 */
  dueCount: number;
  /** 画像里的考试倒计时；没有就是 null。 */
  examDaysLeft: number | null;
  /** 距上次离开过了几天；没记录是 null。 */
  returningDays: number | null;
  /** 今天计划里逾期未完成的项数。 */
  overdue?: number;
  /** 上次打开过的会话标题；没记录就不提。 */
  lastConversationTitle?: string;
  /** 上次停在哪个界面 / 哪道题；比会话标题更具体。 */
  lastPlace?: string;
  /** 上次没做完的一件事；回归时先接它。 */
  openLoop?: string;
  /** 下次打开先做什么；没有更紧迫的提醒时显示。 */
  nextStep?: string;
  /** 当前后端能不能做复习 / 计划。 */
  canReview: boolean;
  canPlan: boolean;
}

function greeting(hour: number): string {
  if (hour < 5) return "夜深了";
  if (hour < 12) return "上午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

/** 只给一句，按紧迫程度取第一条；空字符串表示今天不用多说什么。 */
export function teacherNudge(brief: TeacherBrief): string {
  const { examDaysLeft, overdue = 0, returningDays, dueCount } = brief;
  if (examDaysLeft !== null && examDaysLeft <= 3) {
    return "最后几天，只过错题和公式，别开新题。";
  }
  if (overdue > 0) {
    return `有 ${overdue} 项计划逾期，今天先补一项，别重排整张计划。`;
  }
  if (examDaysLeft !== null && examDaysLeft <= 7) {
    return "考前一周，先保状态，再补漏洞。";
  }
  if (returningDays !== null && returningDays >= 2) {
    const loop = brief.openLoop?.replace(/\s+/g, " ").trim();
    if (loop) {
      const chars = Array.from(loop);
      return `先接上次的：${chars.length > 32 ? `${chars.slice(0, 32).join("")}…` : loop}`;
    }
    return "先接上次的，不用从头开始。";
  }
  if (dueCount >= 10) {
    return "到期有点多，先清 3 个最眼熟的。";
  }
  if (dueCount > 0) {
    return "先把到期的过一遍，再开新内容。";
  }
  return "";
}

/** 欢迎页顶上的一行「老师状态」：今天有什么、距考试多久、上次是什么时候来的。 */
export function TodayBrief({
  brief,
  onReview,
  onPlan,
}: {
  brief: TeacherBrief;
  onReview: () => void;
  onPlan: () => void;
}) {
  const {
    now,
    dueCount,
    examDaysLeft,
    returningDays,
    lastConversationTitle,
    lastPlace,
    canReview,
    canPlan,
  } = brief;
  const parts: string[] = [];
  if (examDaysLeft !== null) parts.push(`距考试 ${examDaysLeft} 天`);
  if (dueCount > 0) parts.push(`${dueCount} 个知识点到期`);
  if (returningDays !== null && returningDays >= 1) {
    const title = lastConversationTitle?.replace(/\s+/g, " ").trim();
    if (title) {
      const chars = Array.from(title);
      parts.push(`上次停在《${chars.length > 16 ? `${chars.slice(0, 16).join("")}…` : title}》`);
    } else if (lastPlace) {
      parts.push(`上次停在${lastPlace}`);
    } else if (returningDays >= 2) {
      parts.push(`上次是 ${returningDays} 天前`);
    }
  }

  const welcomeBack = returningDays !== null && returningDays >= 1;
  const showReview = canReview && dueCount > 0;
  const showPlan = canPlan;
  const next = brief.nextStep?.replace(/\s+/g, " ").trim();
  const nudge = teacherNudge(brief) || (next ? `下一步：${next}` : "");
  if (parts.length === 0 && !showReview && !showPlan && !nudge) return null;

  return (
    <section className="today-brief" aria-label="今天">
      <p className="today-brief-line">
        <strong>
          {welcomeBack ? "欢迎回来，" : ""}
          {greeting(now.getHours())}
        </strong>
        {parts.length > 0 && <span>{parts.join(" · ")}</span>}
      </p>
      {nudge && <p className="today-brief-nudge">{nudge}</p>}
      {(showReview || showPlan) && (
        <div className="today-brief-actions">
          {showReview && (
            <Button type="primary" size="small" icon={<PlayCircleOutlined />} onClick={onReview}>
              开始复习
            </Button>
          )}
          {showPlan && (
            <Button type="text" size="small" icon={<CalendarOutlined />} onClick={onPlan}>
              看计划
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
