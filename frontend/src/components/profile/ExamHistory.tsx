import { Empty, Spin, Tag } from "antd";
import { useEffect, useState } from "react";

import { backendFetch, getConfig } from "../../lib/backend";
import { Sheet } from "../settings/Sheet";

interface ExamRecord {
  id: string;
  subject?: string | null;
  status?: string | null;
  score?: number | null;
  total?: number | null;
  at?: string | null;
}

interface ExamHistoryProps {
  onClose: () => void;
  onBack: () => void;
}

const backendRequest = backendFetch(getConfig);

function parseExam(raw: unknown): ExamRecord | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== "string") return undefined;
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const number = (value: unknown) => (typeof value === "number" ? value : null);
  return {
    id: item.id,
    subject: text(item.subject),
    status: text(item.status),
    score: number(item.score),
    total: number(item.total),
    at: text(item.at),
  };
}

/**
 * 试卷历史。模拟考试（4d）还没做，接口不存在时只留一句"上线后可看"，
 * 形状按 `/bank/exams` 的约定取 `{exams: [...]}`，等 4d 定下来再细化。
 */
export function ExamHistory({ onClose, onBack }: ExamHistoryProps) {
  const [exams, setExams] = useState<ExamRecord[]>();
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    backendRequest("/bank/exams", { signal: controller.signal }).then(
      async (response) => {
        if (controller.signal.aborted) return;
        if (response.status === 404 || response.status === 501) {
          setMissing(true);
          return;
        }
        if (!response.ok) {
          setMissing(true);
          return;
        }
        const body = (await response.json().catch(() => ({}))) as { exams?: unknown };
        const items = Array.isArray(body.exams) ? body.exams : [];
        setExams(items.map(parseExam).filter((item): item is ExamRecord => item !== undefined));
      },
      () => {
        if (!controller.signal.aborted) setMissing(true);
      },
    );
    return () => controller.abort();
  }, []);

  return (
    <Sheet title="试卷历史" onClose={onClose} onBack={onBack}>
      <div className="sheet-page">
        {missing ? (
          <p className="settings-footnote">模拟考试上线后可看。做过的试卷、得分和用时都会记在这里。</p>
        ) : exams === undefined ? (
          <Spin className="answer-loading" />
        ) : exams.length === 0 ? (
          <Empty description="还没有模拟考试记录" />
        ) : (
          <div className="settings-group">
            {exams.map((exam) => (
              <div key={exam.id} className="settings-row">
                <span className="settings-label">{exam.subject ?? "试卷"}</span>
                <span className="settings-value">
                  {exam.score !== null && (
                    <>{exam.total !== null ? `${exam.score} / ${exam.total}` : exam.score}</>
                  )}
                  {exam.status && <Tag>{exam.status}</Tag>}
                  {exam.at && new Date(exam.at).toLocaleDateString("zh-CN")}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Sheet>
  );
}
