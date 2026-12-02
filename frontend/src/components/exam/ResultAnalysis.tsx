import { type ExamResult, kindScoreLabel } from "../../lib/bankExam";
import { byLoss, compareByLoss, lostOf, ratioOf } from "../../lib/examResult";
import { FoldedList, Meter } from "./ResultParts";

/** 分析：分题型、分考点、与近十年真题的对照。条只表示得分率，数字才是结论。 */
export function ResultAnalysis({ result, subject }: { result: ExamResult; subject: string }) {
  const topics = byLoss(result.by_topic);
  const compare = compareByLoss(result.compare);
  return (
    <>
      <section className="exam-result-card">
        <h4 className="exam-result-card-title">分题型</h4>
        <ul className="exam-result-meters">
          {result.by_kind.map((item) => (
            <Meter
              key={item.kind}
              tone
              label={kindScoreLabel(subject, item.kind)}
              value={`${item.score} / ${item.max}`}
              ratio={ratioOf(item.score, item.max)}
              note={`${item.questions} 题`}
            />
          ))}
        </ul>
      </section>

      <section className="exam-result-card">
        <h4 className="exam-result-card-title">分考点</h4>
        <p className="exam-result-hint">按丢分从多到少排，条是得分率。</p>
        <FoldedList
          items={topics}
          className="exam-result-meters"
          itemKey={(item) => item.topic}
          render={(item) => (
            <Meter
              tone
              label={item.topic}
              value={`${item.score} / ${item.max}`}
              ratio={ratioOf(item.score, item.max)}
              note={`${lostOf(item) > 0 ? `丢 ${lostOf(item)} 分 · ` : ""}${item.questions} 题`}
            />
          )}
        />
      </section>

      <section className="exam-result-card">
        <h4 className="exam-result-card-title">与近十年真题的对照</h4>
        <p className="exam-result-hint">看这份卷子的考点比重和历年有没有偏差，以及你在哪里丢分。</p>
        <FoldedList
          items={compare}
          className="exam-result-compare"
          itemKey={(item) => item.topic}
          render={(item) => (
            <li className="exam-result-compare-item">
              <span className="exam-result-compare-topic">{item.topic}</span>
              <dl className="exam-result-trio">
                <div>
                  <dt>本卷占比</dt>
                  <dd>{Math.round(item.exam_share * 100)}%</dd>
                </div>
                <div>
                  <dt>近十年占比</dt>
                  <dd>{Math.round(item.history_share * 100)}%</dd>
                </div>
                <div className={item.lost > 0 ? "is-lost" : undefined}>
                  <dt>丢分</dt>
                  <dd>{item.lost}</dd>
                </div>
              </dl>
            </li>
          )}
        />
      </section>
    </>
  );
}
