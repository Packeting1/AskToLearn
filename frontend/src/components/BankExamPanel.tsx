import { EditOutlined, PlusOutlined } from "@ant-design/icons";
import { Alert, Button, Empty, Popconfirm, Segmented, Select, Tag } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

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
import { Skeleton, SkeletonGroup } from "./Loading";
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

interface BankExamPanelProps {
  /** 成绩页失分题上的「问 AI」：交给上层开一个快捷提问，带上这场考试的 id。 */
  onAsk?: (text: string, examId: string) => void;
  /** 面板开着才把考试浮层挂到 body 上；关掉抽屉就收起来，重开时不会先露出面板。 */
  active?: boolean;
}

/** 模拟考页签：新建整卷 / 仿真卷，以及历史与继续考。 */
export function BankExamPanel({ onAsk, active = true }: BankExamPanelProps) {
  const [subject, setSubject] = useState<Subject>("politics");
  const [kind, setKind] = useState<ExamKind>("real");
  const [papers, setPapers] = useState<BankPaper[]>();
  const [paperId, setPaperId] = useState<string>();
  const [exams, setExams] = useState<Exam[]>();
  const [papersReload, setPapersReload] = useState(0);
  const [papersFailed, setPapersFailed] = useState(false);
  const [examsFailed, setExamsFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [openId, setOpenId] = useState<string>();
  // state 更新是异步的，同一帧里的第二次点击读到的 busy 还是 false。
  const creating = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchPapers(subject, controller.signal).then(
      (list) => {
        if (controller.signal.aborted) return;
        setPapers(list);
        setPapersFailed(false);
      },
      () => {
        if (!controller.signal.aborted) setPapersFailed(true);
      },
    );
    return () => controller.abort();
  }, [subject, papersReload]);

  const applyExams = useCallback((list: Exam[] | null) => {
    if (list === null) {
      // 只是刷新失败时保留上一次的列表，别把学生刚看到的记录清空。
      setExams((current) => current ?? []);
      setExamsFailed(true);
    } else {
      setExams(list);
      setExamsFailed(false);
    }
  }, []);

  const fetchExamList = useCallback(async (signal?: AbortSignal) => {
    try {
      return await fetchExams(undefined, signal);
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchExamList(controller.signal).then((list) => {
      if (!controller.signal.aborted) applyExams(list);
    });
    return () => controller.abort();
  }, [applyExams, fetchExamList]);

  function changeSubject(next: Subject) {
    setSubject(next);
    setPaperId(undefined);
    setPapers(undefined);
    setPapersFailed(false);
  }

  async function create() {
    if (creating.current) return;
    setNotice(undefined);
    if (kind === "real" && !paperId) {
      setNotice("先选一份整卷。");
      return;
    }
    creating.current = true;
    setBusy(true);
    try {
      const exam = await createExam({ kind, subject, paper_id: kind === "real" ? paperId : undefined });
      setOpenId(exam.id);
      applyExams(await fetchExamList());
    } catch (failure) {
      setNotice(failure instanceof Error ? failure.message : "组卷失败，检查题库是否已导入。");
    } finally {
      creating.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="bank-pane">
      <section className="exam-new">
        <Segmented
          block
          disabled={busy}
          value={subject}
          onChange={(value) => changeSubject(value as Subject)}
          options={SUBJECTS.map((item) => ({ label: item.label, value: item.id }))}
        />
        <Segmented
          block
          disabled={busy}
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
            disabled={busy}
            value={paperId}
            loading={papers === undefined && !papersFailed}
            onChange={setPaperId}
            options={paperOptions(papers ?? [])}
          />
        ) : (
          <p className="bank-note">
            按该科最近一年卷面结构抽题，考点按近十年频率加权，年份尽量分散；题目全部取自题库，不编题。时长 180 分钟。
          </p>
        )}
        {papersFailed && (
          <Alert
            type="warning"
            showIcon
            title="题库读不出来，确认后端已导入真题。"
            action={
              <Button
                size="small"
                onClick={() => {
                  setPapersFailed(false);
                  setPapers(undefined);
                  setPapersReload((value) => value + 1);
                }}
              >
                重试
              </Button>
            }
          />
        )}
        {notice && <Alert type="info" showIcon title={notice} />}
        <Button type="primary" icon={<PlusOutlined />} loading={busy} onClick={() => void create()}>
          开始考试
        </Button>
      </section>

      <section className="exam-history">
        <h4 className="learning-subhead">历史</h4>
        {examsFailed && (
          <Alert
            type="warning"
            showIcon
            title="考试记录读不出来，稍后再试。"
            action={
              <Button
                size="small"
                onClick={() => {
                  setExamsFailed(false);
                  void fetchExamList().then(applyExams);
                }}
              >
                重试
              </Button>
            }
          />
        )}
        {exams === undefined ? (
          <SkeletonGroup label="正在读取考试记录">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} height={52} shape="block" />
            ))}
          </SkeletonGroup>
        ) : exams.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有模拟考试记录" />
        ) : (
          <ul className="learner-list">
            {exams.map((exam) => (
              <li key={exam.id} className="exam-history-row">
                <button type="button" className="exam-history-open" onClick={() => setOpenId(exam.id)}>
                  <span className="exam-history-title" title={exam.title}>
                    {exam.title}
                  </span>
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
                      void deleteExam(exam.id)
                        .then(() => {
                          setExams((list) => list?.filter((item) => item.id !== exam.id));
                          setNotice(undefined);
                        })
                        .catch(() => setNotice("这场考试没能删掉，稍后再试。"))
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

      {openId &&
        active &&
        createPortal(
          <ExamSession
            examId={openId}
            onAsk={onAsk ? (text) => onAsk(text, openId) : undefined}
            onClose={() => {
              setOpenId(undefined);
              void fetchExamList().then(applyExams);
            }}
          />,
          document.body,
        )}
    </div>
  );
}
