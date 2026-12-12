import { expect, it } from "vitest";
import { recommendDrill, resultLabel } from "./drills";
import type { Concept, LearningView } from "./learning";
import type { Mistake } from "./mistakes";
import type { PlanView } from "./plan";

const view: LearningView = {
  due: [], weak: [], recent: [], profile: [], exam_days_left: null,
  stats: { correct: 0, attempts: 0, concepts: 0 },
};
const plan: PlanView = { items: [], today: "2026-12-12", exam_days_left: null };
const concept = (display: string): Concept => ({
  display, name: display, correct: 0, attempts: 1, streak: 0, stability: 1,
  due_at: plan.today, last_at: plan.today, retrievability: 0.7,
});

it("优先选择已到期且仍有错题的考点，已攻克的错题不抢先", () => {
  const mistake: Mistake = { id: "1", concept: "积分", at: plan.today, resolved_at: null,
    question: "题", answer: 0, choice: 1, options: ["甲", "乙"], explanation: "解" };
  const data = { ...view, due: [concept("极限"), concept("积分")] };
  expect(recommendDrill(data, { mistakes: [mistake], open_total: 1 }, plan).topic).toBe("积分");
  mistake.resolved_at = plan.today;
  expect(recommendDrill(data, { mistakes: [mistake], open_total: 0 }, plan).topic).toBe("极限");
  expect(recommendDrill(view, { mistakes: [], open_total: 0 }, plan)).toEqual({});
});

it("成绩区分独立、改答与提示后答对", () => {
  const attempt = { choice: 0, level: 0, changes: 0, elapsed_ms: 1000 };
  const round = { question: "题", options: [], hints: [], correct: true, attempt };
  expect(resultLabel(round)).toBe("独立答对");
  attempt.changes++;
  expect(resultLabel(round)).toBe("改答后正确");
  attempt.level++;
  expect(resultLabel(round)).toBe("提示后答对");
  expect(resultLabel({ ...round, correct: false })).toBe("答错");
});
