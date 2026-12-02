import { CameraOutlined, ReloadOutlined } from "@ant-design/icons";
import { Alert, Button, Tag } from "antd";
import { type ChangeEvent, useEffect, useRef, useState } from "react";

import { type BankQuestion, newAttemptId } from "../../lib/bank";
import {
  type GradeResult,
  gradeAnswer,
  gradeDiscussionPrompt,
} from "../../lib/bankGrade";
import { prepareImage } from "../../lib/images";
import { LoadingInline } from "../Loading";
import { GradeReport } from "./GradeReport";

interface BankGradeProps {
  question: BankQuestion;
  /** 输入框里的文字答案（可能是空的，只交图片也行）。 */
  text: string;
  /** 已经看过参考答案：这次批改只存档，不计入掌握度。 */
  viewedAnswer: boolean;
  onAsk?: (text: string) => void;
  /** 「再试一次」：父组件清掉这道题的参考答案，重新作答。 */
  onRetry?: () => void;
  /** 当前配置的模型不能看图时不给上传按钮。 */
  vision?: boolean;
}

/** 主观题的 AI 批改：文字或答案图片，结果按采分点列出。 */
export function BankGrade({ question, text, viewedAnswer, onAsk, onRetry, vision = true }: BankGradeProps) {
  const [image, setImage] = useState<{ url: string; name: string }>();
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GradeResult>();
  const [error, setError] = useState<string>();
  // 同一份作答重试要沿用同一个 id：服务端靠它幂等，不会重复记账。
  const attempt = useRef(newAttemptId());
  const abort = useRef<AbortController>(undefined);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => () => abort.current?.abort(), []);

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    setPreparing(true);
    setError(undefined);
    try {
      const prepared = await prepareImage(picked);
      setImage({ url: prepared.url, name: prepared.filename ?? "答案图片" });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "这张图片读不出来");
    } finally {
      setPreparing(false);
    }
  }

  async function submit() {
    const body = text.trim();
    if (body === "" && !image) return;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const graded = await gradeAnswer(
        {
          question_id: question.id,
          attempt_id: attempt.current,
          text: body || undefined,
          image: image?.url,
          viewed_answer: viewedAnswer,
        },
        controller.signal,
      );
      setResult(graded);
    } catch (failure) {
      if (controller.signal.aborted) {
        setError("已经取消批改。");
      } else {
        setError(failure instanceof Error ? failure.message : "批改失败，请稍后再试");
      }
    } finally {
      setBusy(false);
    }
  }

  function retry() {
    setResult(undefined);
    setImage(undefined);
    setError(undefined);
    attempt.current = newAttemptId();
    onRetry?.();
  }

  if (result) {
    return (
      <div className="bank-grade">
        <GradeReport result={result} />
        <div className="bank-tools">
          <Button icon={<ReloadOutlined />} onClick={retry}>
            再试一次
          </Button>
          {onAsk && (
            <Button onClick={() => onAsk(gradeDiscussionPrompt(question, text, result))}>问问 AI</Button>
          )}
        </div>
      </div>
    );
  }

  const canSubmit = text.trim() !== "" || image !== undefined;
  return (
    <div className="bank-grade">
      <div className="bank-grade-bar">
        <Button
          type="primary"
          ghost
          loading={busy}
          disabled={!canSubmit || preparing}
          onClick={() => void submit()}
        >
          AI 批改
        </Button>
        {vision && (
          <Button icon={<CameraOutlined />} disabled={busy || preparing} onClick={() => file.current?.click()}>
            {image ? "换一张答案图片" : "上传答案图片"}
          </Button>
        )}
        {viewedAnswer && <Tag>已看参考答案，不计入掌握度</Tag>}
        {preparing && <LoadingInline>处理图片</LoadingInline>}
        <input
          ref={file}
          className="bank-grade-file"
          type="file"
          accept="image/*"
          aria-label="选择答案图片"
          onChange={(event) => void pick(event)}
        />
      </div>
      {image && (
        <div className="bank-grade-image" data-no-swipe>
          <img src={image.url} alt="我的答案图片" />
          <Button size="small" onClick={() => setImage(undefined)} disabled={busy}>
            去掉图片
          </Button>
        </div>
      )}
      {busy && <p className="bank-note">正在批改，最长等 45 秒…</p>}
      {busy && (
        <Button size="small" onClick={() => abort.current?.abort()}>
          取消
        </Button>
      )}
      {error && <Alert type="warning" showIcon title={error} />}
    </div>
  );
}
