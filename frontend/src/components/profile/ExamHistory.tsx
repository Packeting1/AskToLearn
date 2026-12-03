import { RightOutlined } from "@ant-design/icons";
import { Button, Empty, Tag } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";

import { type Exam, examStatusLabel, fetchExams } from "../../lib/bankExam";
import { subjectLabel } from "../../lib/bank";
import { ExamSession } from "../exam/ExamSession";
import { Skeleton, SkeletonGroup } from "../Loading";
import { Sheet } from "../settings/Sheet";
import "../../styles/bank-exam.css";

interface ExamHistoryProps {
  onClose: () => void;
  onBack: () => void;
  /** 成绩页失分题上的「问 AI」：开一个快捷提问，带上这场考试的 id。 */
  onAsk?: (text: string, examId: string) => void;
}

const STATUS_COLOR: Record<string, string> = {
  in_progress: "processing",
  submitted: "warning",
  graded: "success",
};

function dateOf(exam: Exam): string {
  const value = exam.submitted_at ?? exam.created_at;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("zh-CN");
}

/** 试卷历史：未交卷的继续考，已交卷的看成绩；点开就是考场或成绩页。 */
export function ExamHistory({ onClose, onBack, onAsk }: ExamHistoryProps) {
  const [exams, setExams] = useState<Exam[]>();
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const controller = useRef<AbortController>(undefined);

  const load = useCallback(() => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    return fetchExams(undefined, current.signal).then(
      (list) => {
        if (current.signal.aborted) return;
        setExams(list);
        setFailed(false);
      },
      () => {
        if (!current.signal.aborted) setFailed(true);
      },
    );
  }, []);

  useEffect(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]);

  function retry() {
    setExams(undefined);
    setFailed(false);
    void load();
  }

  return (
    <Sheet title="试卷历史" onClose={onClose} onBack={onBack}>
      <div className="sheet-page">
        {failed ? (
          <>
            <p className="settings-footnote">
              这个后端还没有模拟考试接口，或者题库还没导入。
            </p>
            <div className="settings-actions">
              <Button onClick={retry}>重试</Button>
            </div>
          </>
        ) : exams === undefined ? (
          <SkeletonGroup label="正在读取试卷列表">
            <div className="settings-group">
              {[0, 1, 2].map((index) => (
                <div key={index} className="settings-row">
                  <span className="profile-exam-main">
                    <Skeleton width={index === 1 ? "52%" : "72%"} height={15} />
                    <Skeleton width="38%" height={12} />
                  </span>
                  <Skeleton width={56} height={20} shape="pill" />
                </div>
              ))}
            </div>
          </SkeletonGroup>
        ) : exams.length === 0 ? (
          <Empty description="还没有模拟考试记录" />
        ) : (
          <div className="settings-group">
            {exams.map((exam) => (
              <button
                key={exam.id}
                type="button"
                className="settings-row exam-history-row profile-exam-row"
                onClick={() => setOpenId(exam.id)}
              >
                <span className="profile-exam-main">
                  <span className="profile-exam-title">{exam.title}</span>
                  <span className="profile-exam-meta">
                    {subjectLabel(exam.subject)} · {dateOf(exam)}
                  </span>
                </span>
                <span className="profile-exam-side">
                  <Tag color={STATUS_COLOR[exam.status]}>{examStatusLabel(exam.status)}</Tag>
                  {exam.score !== null && (
                    <span className="profile-exam-score">
                      {exam.score} / {exam.total_score}
                    </span>
                  )}
                </span>
                <RightOutlined className="settings-chevron" />
              </button>
            ))}
          </div>
        )}
      </div>
      {openId && (
        <ExamSession
          examId={openId}
          onAsk={onAsk ? (text) => onAsk(text, openId) : undefined}
          onClose={() => {
            setOpenId(undefined);
            void load();
          }}
        />
      )}
    </Sheet>
  );
}
