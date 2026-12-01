import { AudioOutlined, CloseOutlined, PictureOutlined, StopOutlined } from "@ant-design/icons";
import { Sender } from "@ant-design/x";
import { Button, Space, Tooltip, Typography } from "antd";
import type { FileUIPart } from "ai";
import { useEffect, useRef, useState } from "react";

import { type Capabilities, transcribe } from "../lib/api";
import { describeError, describeMicError } from "../lib/errors";
import { MAX_IMAGES, prepareImage } from "../lib/images";
import { outgoingMessage } from "../lib/quote";
import { type Recorder, startRecording } from "../lib/recorder";
import { recordingToWav } from "../lib/wav";

const MAX_RECORDING_SECONDS = 120;

/**
 * Sender 只用文字是否为空判断发送按钮能否点，所以只贴了图片、或只选中了引用时先塞一个空格。
 * 提交时会 trim，这个空格不会进问题里。
 */
const EMPTY_VALUE_PLACEHOLDER = " ";

type RecordingPhase = "idle" | "recording" | "transcribing";

interface ComposerProps {
  busy: boolean;
  capabilities: Capabilities;
  quote?: string;
  onQuoteChange: (quote: string | undefined) => void;
  onSend: (text: string, images: FileUIPart[]) => void;
  onStop: () => void;
  /** 在用户手势里预热朗读播放器，自动朗读才不会被浏览器拦截。 */
  onPrime: () => void;
  /** 开始录音前调用：正在朗读时要先停下来，否则会被麦克风录进去。 */
  onVoiceStart: () => void;
}

function formatSeconds(total: number): string {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function Composer({
  busy,
  capabilities,
  quote,
  onQuoteChange,
  onSend,
  onStop,
  onPrime,
  onVoiceStart,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<FileUIPart[]>([]);
  const [phase, setPhase] = useState<RecordingPhase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [notice, setNotice] = useState<string>();
  const recorderRef = useRef<Recorder | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => recorderRef.current?.cancel(), []);

  useEffect(() => {
    if (phase !== "recording") return;
    const startedAt = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 250);
    return () => clearInterval(timer);
  }, [phase]);

  async function addImages(files: File[]) {
    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      setNotice(`一次最多添加 ${MAX_IMAGES} 张图片`);
      return;
    }
    setNotice(files.length > room ? `一次最多添加 ${MAX_IMAGES} 张图片，多出的已忽略` : undefined);
    try {
      const prepared = await Promise.all(files.slice(0, room).map(prepareImage));
      setImages((current) => [...current, ...prepared].slice(0, MAX_IMAGES));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法添加图片");
    }
  }

  function removeImage(index: number) {
    setImages((current) => current.filter((_, i) => i !== index));
  }

  async function startVoice() {
    // 先去停朗读，再申请麦克风：免得朗读声被人声输入录进去，也免得权限弹窗期间还在响。
    onVoiceStart();
    setNotice(undefined);
    try {
      recorderRef.current = await startRecording();
      setSeconds(0);
      setPhase("recording");
    } catch (error) {
      setNotice(describeMicError(error));
    }
  }

  async function finishVoice() {
    const recorder = recorderRef.current;
    if (!recorder) return;
    recorderRef.current = null;
    setPhase("transcribing");
    try {
      const wav = await recordingToWav(await recorder.stop());
      const transcript = await transcribe(wav);
      if (!transcript) {
        setNotice("没有识别到内容，请再说一次");
      } else {
        setText((current) => (current.trim() ? `${current.trim()} ${transcript}` : transcript));
      }
    } catch (error) {
      setNotice(error instanceof Error ? describeError(error) : "语音识别失败");
    } finally {
      setPhase("idle");
    }
  }

  const autoStopRef = useRef(finishVoice);
  useEffect(() => {
    autoStopRef.current = finishVoice;
  });
  useEffect(() => {
    if (phase === "recording" && seconds >= MAX_RECORDING_SECONDS) void autoStopRef.current();
  }, [phase, seconds]);

  function submit(raw: string) {
    const question = raw.trim();
    if (busy || phase !== "idle") return;
    // 引用和问题拼成一条消息：引用写成 `>` 引用块，模型才能看到被选中的那段内容。
    const message = outgoingMessage(quote, question);
    if (message === undefined && images.length === 0) return;
    onPrime();
    onSend(message ?? "", images);
    setText("");
    setImages([]);
    setNotice(undefined);
    onQuoteChange(undefined);
  }

  const toolsBusy = busy || phase !== "idle";
  const header =
    quote || images.length > 0 ? (
      <div className="composer-header">
        {quote && (
          <div className="quote-bar">
            <div className="quote-bar-text">
              <Typography.Text type="secondary" className="quote-bar-label">
                引用
              </Typography.Text>
              <Typography.Paragraph className="quote-bar-body" ellipsis={{ rows: 2 }}>
                {quote}
              </Typography.Paragraph>
            </div>
            <Tooltip title="取消引用">
              <Button
                type="text"
                size="small"
                aria-label="取消引用"
                icon={<CloseOutlined />}
                onClick={() => onQuoteChange(undefined)}
              />
            </Tooltip>
          </div>
        )}
        {images.length > 0 && (
          <div className="attachments">
            {images.map((image, index) => (
              <div className="attachment" key={`${image.filename}-${index}`}>
                <img src={image.url} alt={image.filename ?? "图片"} />
                <Button
                  className="attachment-remove"
                  type="text"
                  size="small"
                  shape="circle"
                  aria-label="移除图片"
                  icon={<CloseOutlined />}
                  onClick={() => removeImage(index)}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    ) : undefined;

  const prefix = capabilities.vision || capabilities.stt ? (
    <Space size={2} className="composer-tools">
      {capabilities.vision && (
        <Tooltip title={images.length >= MAX_IMAGES ? `最多 ${MAX_IMAGES} 张图片` : "添加图片"}>
          <Button
            type="text"
            shape="circle"
            aria-label="添加图片"
            icon={<PictureOutlined />}
            disabled={toolsBusy || images.length >= MAX_IMAGES}
            onClick={() => fileInputRef.current?.click()}
          />
        </Tooltip>
      )}
      {capabilities.stt && (
        <Tooltip title={phase === "recording" ? "结束录音" : "语音提问"}>
          <Button
            type="text"
            shape="circle"
            aria-label={phase === "recording" ? "结束录音" : "语音提问"}
            danger={phase === "recording"}
            icon={phase === "recording" ? <StopOutlined /> : <AudioOutlined />}
            disabled={phase === "transcribing"}
            onClick={() => void (phase === "recording" ? finishVoice() : startVoice())}
          />
        </Tooltip>
      )}
    </Space>
  ) : undefined;

  const status = [
    phase === "recording" ? `录音中 ${formatSeconds(seconds)}，点停止结束` : undefined,
    phase === "transcribing" ? "识别中…" : undefined,
    notice,
  ].find((line) => line !== undefined);

  return (
    <div className="composer">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          void addImages(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <Sender
        value={
          text === "" && (images.length > 0 || quote) ? EMPTY_VALUE_PLACEHOLDER : text
        }
        onChange={(next) => {
          setNotice(undefined);
          setText(next === EMPTY_VALUE_PLACEHOLDER ? "" : next);
        }}
        onSubmit={submit}
        onPasteFile={(files) => {
          if (capabilities.vision) void addImages(Array.from(files));
        }}
        loading={busy}
        onCancel={onStop}
        placeholder="输入你的问题，Enter 发送，Shift+Enter 换行"
        autoSize={{ minRows: 1, maxRows: 6 }}
        header={header}
        prefix={prefix}
        footer={
          status ? (
            <Typography.Text type={phase === "recording" ? "danger" : "secondary"}>
              {status}
            </Typography.Text>
          ) : undefined
        }
      />
    </div>
  );
}
