import { CheckCircleFilled, CloseOutlined } from "@ant-design/icons";
import { Alert, App as AntApp, Button, Progress } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";

import "../../styles/settings.css";
import "../../styles/survey.css";
import {
  SAVE_DELAY_MS,
  type SurveyQuestion,
  type SurveyView,
  cleanAnswer,
  clearSectionAnswers,
  clearSurvey,
  createSection,
  fetchSurvey,
  progressOf,
  saveAnswers,
  sectionOf,
  surveySubjects,
} from "../../lib/survey";
import { LoadingBlock } from "../Loading";
import { SurveyField } from "./SurveyField";

interface SurveyFlowProps {
  /** 以后再说、Esc、完成后离开。 */
  onClose: () => void;
  /** 「让 AI 根据这些重新分析我的情况」：新开一个会话并自动发送。 */
  onAskAI: () => void;
}

type Step = "basics" | "subjects" | "done";

const STEP_ORDER: Step[] = ["basics", "subjects", "done"];

const LEADS: Record<Step, string> = {
  basics: "先说说你的基本情况，AI 之后就不必再问了。",
  subjects: "按报考科目给自己打个分，AI 会按这个难度出题。",
  done: "填好了，随时可以再改。",
};

/** 全屏问卷：基本情况 → 各科自评 → 完成。答案改动防抖写回后端，改一题不会立刻重排计划。 */
export function SurveyFlow({ onClose, onAskAI }: SurveyFlowProps) {
  const { modal } = AntApp.useApp();
  const [view, setView] = useState<SurveyView>();
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState<Step>("basics");
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [finishing, setFinishing] = useState(false);
  const [saving, setSaving] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastStep = useRef(step);
  const goStep = (next: Step) => {
    setDirection(STEP_ORDER.indexOf(next) >= STEP_ORDER.indexOf(step) ? "forward" : "back");
    setStep(next);
  };

  useEffect(() => {
    const changed = lastStep.current !== step;
    lastStep.current = step;
    bodyRef.current?.scrollTo?.({ top: 0 });
    // 换步骤后原来的按钮已经卸载，焦点要落到新内容上，读屏才会从第一步开始读。
    if (changed) bodyRef.current?.focus({ preventScroll: true });
  }, [step]);
  /** 正在生成的科目，或正在清空的节 id；对应的按钮转圈。 */
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const panel = useRef<HTMLDivElement>(null);

  /** 还没写进后端的答案；失败时留在里面，下次改动一起重发。 */
  const pending = useRef<Record<string, unknown>>({});
  const timer = useRef<number>(undefined);
  /** 一串写请求按顺序发，后写的不会被先写的覆盖。 */
  const queue = useRef<Promise<void>>(Promise.resolve());

  const push = useCallback(() => {
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length === 0) return Promise.resolve();
    setSaving(true);
    return saveAnswers(patch)
      .then(
        (saved) => {
          // 保存期间又改过的题以本地为准。
          setView((current) =>
            current && saved
              ? { ...saved, answers: { ...saved.answers, ...pending.current } }
              : current,
          );
          setError(undefined);
        },
        (reason: unknown) => {
          pending.current = { ...patch, ...pending.current };
          setError(reason instanceof Error ? reason.message : "答案没保存上");
        },
      )
      .finally(() => setSaving(false));
  }, []);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    queue.current = queue.current.then(push);
    return queue.current;
  }, [push]);

  // 离开问卷先把防抖里的答案写完：App 关掉问卷后会立刻重读状态，抢在前面就会显示成还没填。
  const close = useCallback(() => {
    void flush().finally(onClose);
  }, [flush, onClose]);

  const reload = useCallback(async () => {
    try {
      const found = await fetchSurvey();
      if (!found) {
        setFailed(true);
        return;
      }
      setView(found);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 关掉时把防抖窗口里的最后一笔答案送出去；组件已经卸载，画面不用再更新。
  useEffect(() => () => void flush(), [flush]);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, [close]);

  function change(question: SurveyQuestion, value: unknown) {
    const clean = cleanAnswer(question, value);
    if (clean === undefined) return;
    setView((current) => {
      if (!current) return current;
      const answers = { ...current.answers };
      if (clean === null) delete answers[question.id];
      else answers[question.id] = clean;
      return { ...current, answers };
    });
    pending.current[question.id] = clean;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  async function generate(subject: string, existing: boolean) {
    setBusy(subject);
    setError(undefined);
    try {
      await flush();
      await createSection(subject, existing);
      await reload();
      setSkipped((current) => {
        const next = new Set(current);
        next.delete(subject);
        return next;
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "没能生成，稍后再试");
    } finally {
      setBusy(undefined);
    }
  }

  async function skip(sectionId: string) {
    setBusy(sectionId);
    setError(undefined);
    try {
      await flush();
      await clearSectionAnswers(sectionId);
      await reload();
      setSkipped((current) => new Set(current).add(sectionId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "没能跳过，稍后再试");
    } finally {
      setBusy(undefined);
    }
  }

  function restart() {
    modal.confirm({
      title: "重新填一遍问卷？",
      content: "会清空所有答案和已生成的分科细问；画像里已经写进去的值不会变，可以在个人资料里改。",
      okText: "重新填写",
      cancelText: "取消",
      okButtonProps: { danger: true },
      // 清空问卷不可恢复，默认焦点放在「取消」。
      autoFocusButton: "cancel",
      onOk: async () => {
        try {
          await clearSurvey();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : "没能清空，稍后再试");
          return;
        }
        pending.current = {};
        setSkipped(new Set());
        goStep("basics");
        await reload();
      },
    });
  }

  async function finish() {
    if (finishing) return;
    setFinishing(true);
    try {
      await flush();
      goStep("done");
    } finally {
      setFinishing(false);
    }
  }

  const basics = view?.sections.find((section) => section.kind === "basics");
  const progress = view && progressOf(view);

  function questions(title: string, questions: SurveyQuestion[]) {
    return (
      <div className="settings-group survey-questions" role="group" aria-label={title}>
        {questions.map((question) => (
          <div key={question.id} className="survey-question">
            <p className="survey-question-text">{question.text}</p>
            {question.hint && <p className="survey-hint">{question.hint}</p>}
            <SurveyField
              question={question}
              value={view?.answers[question.id]}
              onChange={(value) => change(question, value)}
            />
          </div>
        ))}
      </div>
    );
  }

  function body() {
    if (failed) {
      return (
        <Alert
          type="error"
          showIcon
          title="读不到问卷，确认后端已启动并开启了记忆功能。"
          action={
            <Button size="small" onClick={() => void reload()}>
              重试
            </Button>
          }
        />
      );
    }
    if (!view || !progress) return <LoadingBlock className="survey-loading" />;

    if (step === "basics") {
      return basics ? questions(basics.title, basics.questions) : null;
    }

    if (step === "subjects") {
      return surveySubjects(view).map((subject) => {
        const section = sectionOf(view, subject);
        const open = section !== undefined && !skipped.has(section.id);
        return (
          <section key={subject} className="survey-card">
            <header className="survey-card-head">
              <h3 className="survey-card-title">{section?.title ?? subject}</h3>
              {section?.source === "static" && <span className="survey-tag">静态大纲</span>}
              <div className="survey-card-actions">
                {section ? (
                  <>
                    <Button
                      size="small"
                      loading={busy === subject}
                      onClick={() => void generate(subject, true)}
                    >
                      重新生成
                    </Button>
                    <Button
                      size="small"
                      type="text"
                      loading={busy === section.id}
                      onClick={() => void skip(section.id)}
                    >
                      跳过这一科
                    </Button>
                  </>
                ) : (
                  <Button
                    size="small"
                    type="primary"
                    loading={busy === subject}
                    onClick={() => void generate(subject, false)}
                  >
                    AI 帮我细化
                  </Button>
                )}
              </div>
            </header>
            {open
              ? questions(section.title, section.questions)
              : !section && (
                  <p className="settings-footnote">
                    让 AI 按考研大纲列出这一科的考点，你只要打一下熟不熟。
                  </p>
                )}
          </section>
        );
      });
    }

    return (
      <div className="survey-done">
        <CheckCircleFilled className="survey-done-icon" />
        <h3>问卷填好了</h3>
        <p className="settings-footnote">
          以后想改，随时从「个人资料 → 调查问卷」或「设置 → 学习与记忆」进来。
        </p>
        <div className="survey-actions">
          <Button type="primary" onClick={onAskAI}>
            让 AI 根据这些重新分析我的情况
          </Button>
          <Button onClick={close}>回到对话</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="survey-backdrop">
      <div
        ref={panel}
        className="survey-panel"
        role="dialog"
        aria-modal="true"
        aria-label="个人调查问卷"
        tabIndex={-1}
      >
        <header className="survey-head">
          <div className="survey-head-text">
            <h2 className="survey-title">个人调查问卷</h2>
            <p className="survey-lead">{LEADS[step]}</p>
          </div>
          <div className="survey-head-actions">
            {view && view.status !== "none" && (
              <Button
                size="small"
                type="text"
                onClick={restart}
                disabled={busy !== undefined || finishing}
              >
                重新作答
              </Button>
            )}
            <Button type="text" icon={<CloseOutlined />} aria-label="以后再说" onClick={close}>
              以后再说
            </Button>
          </div>
        </header>

        {progress && step !== "done" && (
          <div className="survey-progress">
            <Progress
              percent={progress.total === 0 ? 0 : Math.round((progress.answered / progress.total) * 100)}
              showInfo={false}
              size="small"
              aria-label="问卷完成进度"
            />
            <span className="survey-progress-text">
              已填 {progress.answered} / {progress.total} 题
            </span>
            {/* 固定占一格：保存中出现 / 消失时进度条不跟着变宽变窄。 */}
            <span className="survey-saving" role="status">
              {saving ? "保存中…" : "\u00A0"}
            </span>
          </div>
        )}

        <div ref={bodyRef} className="survey-body" tabIndex={-1}>
          {error && <Alert className="survey-error" type="warning" showIcon title={error} />}
          <div key={step} className="survey-step" data-direction={direction}>
            {body()}
          </div>
        </div>

        <footer className="survey-foot">
          {step === "basics" && (
            <Button type="primary" onClick={() => goStep("subjects")}>
              下一步：各科自评
            </Button>
          )}
          {step === "subjects" && (
            <>
              <Button disabled={finishing} onClick={() => goStep("basics")}>
                上一步
              </Button>
              <Button type="primary" loading={finishing} onClick={() => void finish()}>
                完成
              </Button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
