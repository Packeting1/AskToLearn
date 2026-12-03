import { Alert, Button } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import "../../styles/bank-exam.css";

import { type ExamDetail, fetchExam } from "../../lib/bankExam";
import { LoadingBlock } from "../Loading";
import { ExamResult } from "./ExamResult";
import { ExamRoom } from "./ExamRoom";

interface ExamSessionProps {
  examId: string;
  onClose: () => void;
  /** 失分题上的「问 AI」；不传就不显示。 */
  onAsk?: (text: string) => void;
}

/** 一场模拟考试：未交卷进考场，交卷后进成绩页；「再考一次」换一场卷子。 */
export function ExamSession({ examId, onClose, onAsk }: ExamSessionProps) {
  const [id, setId] = useState(examId);
  const [detail, setDetail] = useState<ExamDetail>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [retrying, setRetrying] = useState(false);
  const controller = useRef<AbortController>(undefined);

  // id 变化（再考一次）和交卷后刷新都走这里，试卷和已保存的作答一起重取。
  const load = useCallback(() => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    return fetchExam(id, current.signal).then(
      (next) => {
        if (current.signal.aborted) return;
        setDetail(next);
        setError(undefined);
      },
      (failure) => {
        if (current.signal.aborted) return;
        setError(failure instanceof Error ? failure.message : "这场考试打不开");
      },
    );
  }, [id]);

  useEffect(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]);

  const ready = detail?.exam.id === id;
  if (error && !ready) {
    return (
      <section className="exam-overlay exam-session" role="dialog" aria-modal="true" aria-label="模拟考试">
        <Alert type="warning" showIcon title={error} />
        <div className="exam-session-actions">
          <Button
            type="primary"
            loading={retrying}
            onClick={() => {
              setRetrying(true);
              void load().finally(() => setRetrying(false));
            }}
          >
            重试
          </Button>
          <Button onClick={onClose}>返回</Button>
        </div>
      </section>
    );
  }
  if (!ready || !detail) {
    return (
      <section className="exam-overlay exam-session" role="dialog" aria-modal="true" aria-label="模拟考试">
        <LoadingBlock label="正在打开考试" />
      </section>
    );
  }
  if (detail.exam.status === "in_progress") {
    return (
      <ExamRoom
        detail={detail}
        onExit={onClose}
        onSubmitted={(exam, note) => {
          setNotice(note);
          setDetail((current) => (current ? { ...current, exam } : current));
          void load();
        }}
      />
    );
  }
  return (
    <ExamResult
      detail={detail}
      notice={notice}
      onGradingDone={() => setNotice(undefined)}
      onExit={onClose}
      onAsk={onAsk}
      onRestart={(exam) => {
        setNotice(undefined);
        setId(exam.id);
      }}
    />
  );
}
