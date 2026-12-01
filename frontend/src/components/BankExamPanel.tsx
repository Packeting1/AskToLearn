import { EditOutlined, PlusOutlined } from "@ant-design/icons";
import { Alert, Button, Empty, Popconfirm, Segmented, Select, Spin, Tag } from "antd";
import { useCallback, useEffect, useState } from "react";

import { type BankPaper, SUBJECTS, type Subject, fetchPapers } from "../lib/bank";
import {
  type Exam,
  type ExamKind,
  createExam,
  deleteExam,
  examStatusLabel,
  fetchExams,
  paperOptions,
} from "../lib/bankExam";
import { ExamSession } from "./exam/ExamSession";

const STATUS_COLOR: Record<string, string> = {
  in_progress: "processing",
  submitted: "warning",
  graded: "success",
};

function examDate(exam: Exam): string {
  const value = exam.submitted_at ?? exam.created_at;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("zh-CN");
}

/** 模拟考页签：新建整卷 / 仿真卷，以及历史与继续考。 */
export function BankExamPanel() {
  const [subject, setSubject] = useState<Subject>("politics");
  const [kind, setKind] = useState<ExamKind>("real");
  const [papers, setPapers] = useState<BankPaper[]>();
  const [paperId, setPaperId] = useState<string>();
  const [exams, setExams] = useState<Exam[]>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [openId, setOpenId] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    fetchPapers(subject, controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) setPapers(list);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [subject]);

  const loadExams = useCallback(async (signal?: AbortSignal) => {
    try {
      const list = await fetchExams(undefined, signal);
      if (!signal?.aborted) {
        setExams(list);
        setFailed(false);
      }
    } catch {
      if (!signal?.aborted) {
        setExams([]);
        setFailed(true);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchExams(undefined, controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) {
          setExams(list);
          setFailed(false);
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setExams([]);
          setFailed(true);
        }
      },
    );
    return () => controller.abort();
  }, []);

  function changeSubject(next: Subject) {
    setSubject(next);
    setPaperId(undefined);
    setPapers(undefined);
  }

  async function create() {
    setNotice(undefined);
    if (kind === "real" && !paperId) {
      setNotice("先选一份整卷。");
      return;
    }
    setBusy(true);
    try {
      const exam = await createExam({ kind, subject, paper_id: kind === "real" ? paperId : undefined });
      setOpenId(exam.id);
      await loadExams();
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : "组卷失败，检查题库是否已导入。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bank-pane">
      <section className="exam-new">
        <Segmented
          block
          value={subject}
          onChange={(value) => changeSubject(value as Subject)}
          options={SUBJECTS.map((item) => ({ label: item.label, value: item.id }))}
        />
        <Segmented
          block
          value={kind}
          onChange={(value) => setKind(value as ExamKind)}
          options={[
            { label: "整卷真题", value: "real" },
            { label: "仿真卷", value: "simulated" },
          ]}
        />
        {kind === "real" ? (
          <Select<string>
            placeholder="选一份整卷"
            aria-label="整卷"
            value={paperId}
            loading={papers === undefined}
            onChange={setPaperId}
            options={paperOptions(papers ?? [])}
          />
        ) : (
          <p className="bank-note">
            按该科最近一年卷面结构抽题，考点按近十年频率加权，年份尽量分散；题目全部取自题库，不编题。时长 180 分钟。
          </p>
        )}
        {failed && <Alert type="warning" showIcon title="题库读不出来，确认后端已导入真题。" />}
        {notice && <Alert type="info" showIcon title={notice} />}
        <Button type="primary" icon={<PlusOutlined />} loading={busy} onClick={() => void create()}>
          开始考试
        </Button>
      </section>

      <section className="exam-history">
        <h4 className="learning-subhead">历史</h4>
        {exams === undefined ? (
          <Spin className="learning-loading" />
        ) : exams.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有模拟考试记录" />
        ) : (
          <ul className="learner-list">
            {exams.map((exam) => (
              <li key={exam.id} className="exam-history-row">
                <button type="button" className="exam-history-open" onClick={() => setOpenId(exam.id)}>
                  <span className="exam-history-title">{exam.title}</span>
                  <span className="exam-history-meta">
                    <Tag color={STATUS_COLOR[exam.status]}>{examStatusLabel(exam.status)}</Tag>
                    <span className="bank-score">
                      {exam.score === null ? "—" : exam.score} / {exam.total_score}
                    </span>
                    <span>{examDate(exam)}</span>
                  </span>
                </button>
                <div className="exam-history-actions">
                  <Button
                    size="small"
                    icon={<EditOutlined />}
                    onClick={() => setOpenId(exam.id)}
                  >
                    {exam.status === "in_progress" ? "继续考" : "看成绩"}
                  </Button>
                  <Popconfirm
                    title="删除这场考试？"
                    okText="删除"
                    cancelText="取消"
                    onConfirm={() =>
                      void deleteExam(exam.id).then(() => setExams((list) => list?.filter((item) => item.id !== exam.id)))
                    }
                  >
                    <Button size="small" danger>
                      删除
                    </Button>
                  </Popconfirm>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {openId && (
        <ExamSession
          examId={openId}
          onClose={() => {
            setOpenId(undefined);
            void loadExams();
          }}
        />
      )}
    </div>
  );
}
