import type { FileUIPart } from "ai";
import {
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { type Capabilities, transcribe } from "../lib/api";
import { describeError, describeMicError } from "../lib/errors";
import { MAX_IMAGES, prepareImage } from "../lib/images";
import { type Recorder, startRecording } from "../lib/recorder";
import { recordingToWav } from "../lib/wav";

const MAX_RECORDING_SECONDS = 120;

type RecordingPhase = "idle" | "recording" | "transcribing";

interface ComposerProps {
  busy: boolean;
  capabilities: Capabilities;
  onSend: (text: string, images: FileUIPart[]) => void;
  onStop: () => void;
}

function formatSeconds(total: number): string {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function Composer({ busy, capabilities, onSend, onStop }: ComposerProps) {
  const [text, setText] = useState("");
  const [images, setImages] = useState<FileUIPart[]>([]);
  const [phase, setPhase] = useState<RecordingPhase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [notice, setNotice] = useState<string>();
  const recorderRef = useRef<Recorder | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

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

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (!capabilities.vision) return;
    const files = Array.from(event.clipboardData.files).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (files.length === 0) return;
    event.preventDefault();
    void addImages(files);
  }

  async function startVoice() {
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
        textareaRef.current?.focus();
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

  function submit() {
    const question = text.trim();
    if ((!question && images.length === 0) || busy || phase !== "idle") return;
    onSend(question, images);
    setText("");
    setImages([]);
    setNotice(undefined);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    submit();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // 输入法选词时按 Enter 是确认候选词，不能当作发送。
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  const canSend = (text.trim() !== "" || images.length > 0) && phase === "idle";

  return (
    <form className="composer" onSubmit={onSubmit}>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {images.length > 0 && (
        <ul className="attachments">
          {images.map((image, index) => (
            <li key={`${image.filename}-${index}`}>
              <img src={image.url} alt={image.filename ?? "图片"} />
              <button
                type="button"
                className="remove"
                aria-label="移除图片"
                onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-row">
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder="输入你的问题，Enter 发送，Shift+Enter 换行"
          rows={2}
        />
        {busy ? (
          <button type="button" className="secondary" onClick={onStop}>
            停止
          </button>
        ) : (
          <button type="submit" disabled={!canSend}>
            发送
          </button>
        )}
      </div>
      {(capabilities.vision || capabilities.stt) && (
        <div className="composer-tools">
          {capabilities.vision && (
            <>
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
              <button
                type="button"
                className="secondary small"
                disabled={images.length >= MAX_IMAGES}
                onClick={() => fileInputRef.current?.click()}
              >
                图片
              </button>
            </>
          )}
          {capabilities.stt && (
            <button
              type="button"
              className={`secondary small${phase === "recording" ? " recording" : ""}`}
              disabled={phase === "transcribing"}
              onClick={() => void (phase === "recording" ? finishVoice() : startVoice())}
            >
              {phase === "recording"
                ? `停止录音 ${formatSeconds(seconds)}`
                : phase === "transcribing"
                  ? "识别中…"
                  : "语音"}
            </button>
          )}
        </div>
      )}
    </form>
  );
}
