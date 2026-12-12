import {
  BulbOutlined,
  EditOutlined,
  HighlightOutlined,
  PictureOutlined,
  ReadOutlined,
} from "@ant-design/icons";
import { Attachments, type AttachmentsProps, Sender } from "@ant-design/x";
import { Button, Flex, type GetRef, Segmented, Tooltip, Typography, Upload } from "antd";
import type { FileUIPart } from "ai";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { ImageEditor } from "./ImageEditor";
import { type Capabilities, transcribe } from "../lib/api";
import { createDraftWriter, loadDraft } from "../lib/drafts";
import { describeError, describeMicError } from "../lib/errors";
import { MAX_IMAGES, prepareImage } from "../lib/images";
import {
  DETAIL_OPTIONS,
  type DetailLevel,
  type SendShortcut,
  THINKING_OPTIONS,
  type ThinkingLevel,
  detailLabel,
  thinkingLabel,
} from "../lib/prefs";
import { outgoingMessage } from "../lib/quote";
import { isTouchDevice } from "../lib/platform";
import { type Recorder, startRecording } from "../lib/recorder";
import { recordingToWav } from "../lib/wav";

const MAX_RECORDING_SECONDS = 120;

type RecordingPhase = "idle" | "recording" | "transcribing";
type Picture = NonNullable<AttachmentsProps["items"]>[number];

interface ComposerProps {
  busy: boolean;
  capabilities: Capabilities;
  quote?: string;
  sendShortcut: SendShortcut;
  thinking: ThinkingLevel;
  onThinkingChange: (level: ThinkingLevel) => void;
  detail: DetailLevel;
  onDetailChange: (level: DetailLevel) => void;
  onQuoteChange: (quote: string | undefined) => void;
  onSend: (text: string, images: FileUIPart[]) => void;
  onStop: () => void;
  /** 开始录音前调用：正在朗读时要先停下来，否则会被麦克风录进去。 */
  onVoiceStart: () => void;
  /** 把当前画板导出成图片发出去；没有画板就不传。 */
  onQuoteBoard?: () => Promise<File | undefined>;
  /** 打开时先放进输入框的图片（画板里框选出来的那块）。 */
  initialFiles?: File[];
  /** 画板有新内容时返回要随这条消息附上的图；没有就不传 / 返回 undefined。 */
  onAutoBoard?: () => Promise<File | undefined>;
  /** 外面递来的预填（画板旁观的提示）：id 变了才再填一次。 */
  prefill?: { id: number; text: string; files: File[] };
  /** 这个会话的草稿键（通常是会话 id）；不传就不存草稿，比如一次性的快捷提问。 */
  draftKey?: string;
  standaloneDraft?: boolean;
}

let pictureCount = 0;

function toPicture(part: FileUIPart): Picture {
  pictureCount += 1;
  return {
    uid: `picture-${pictureCount}`,
    name: part.filename ?? "图片",
    type: part.mediaType,
    url: part.url,
    status: "done",
  };
}

function toPart(picture: Picture): FileUIPart {
  return {
    type: "file",
    mediaType: picture.type ?? "image/jpeg",
    filename: picture.name,
    url: picture.url ?? "",
  };
}

/** 触屏上没有"按住 Shift"这回事，快捷键提示只会把一行占位字挤成好几行。 */
function placeholderFor(sendShortcut: SendShortcut): string {
  if (isTouchDevice()) return "输入你的问题";
  return sendShortcut === "ctrl"
    ? "输入你的问题，Ctrl+Enter 发送，Enter 换行"
    : "输入你的问题，Enter 发送，Shift+Enter 换行";
}

function formatSeconds(total: number): string {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** 输入条左侧的一颗文字工具：桌面靠 Tooltip 解释，触屏靠可见文字和 aria-label。 */
function ToolButton({
  title,
  label,
  icon,
  disabled,
  onClick,
  children,
}: {
  title: string;
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <Tooltip title={title}>
      <Button type="text" aria-label={label} icon={icon} disabled={disabled} onClick={onClick}>
        {children}
      </Button>
    </Tooltip>
  );
}

export function Composer({
  busy,
  capabilities,
  quote,
  sendShortcut,
  thinking,
  onThinkingChange,
  detail,
  onDetailChange,
  onQuoteChange,
  onSend,
  onStop,
  onVoiceStart,
  onQuoteBoard,
  initialFiles,
  onAutoBoard,
  prefill,
  draftKey,
  standaloneDraft,
}: ComposerProps) {
  // 草稿按会话分开存：切走再回来、窗口被系统回收重开，没发出去的字都还在。
  // ChatView 每个会话挂一个实例（key 是会话 id），所以打开时读一次就够。
  const [text, setText] = useState(() => (draftKey ? loadDraft(draftKey) : ""));
  const [images, setImages] = useState<Picture[]>([]);
  const [phase, setPhase] = useState<RecordingPhase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [notice, setNotice] = useState<string>();
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  /** 还在压缩的图片数；压缩完才能发送，否则这张图会漏在这条消息外面。 */
  const [preparing, setPreparing] = useState(0);
  /** 正在编辑的图片的 uid。 */
  const [editing, setEditing] = useState<string>();
  const recorderRef = useRef<Recorder | null>(null);
  const startingRef = useRef(false);
  const aliveRef = useRef(true);
  const senderRef = useRef<GetRef<typeof Sender>>(null);
  const attachmentsRef = useRef<GetRef<typeof Attachments>>(null);
  const draftWriter = useRef<ReturnType<typeof createDraftWriter>>(undefined);
  const textRef = useRef("");

  // 只有用户自己动的字才写草稿；预填和读出来的草稿走 setText，不会反过来改写存储。
  function updateText(next: string) {
    setText(next);
    if (draftKey) (draftWriter.current ??= createDraftWriter()).write(draftKey, next, standaloneDraft, standaloneDraft ? quote : undefined);
  }

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  useEffect(() => {
    // 卸载（切会话）和切后台（可能被系统直接回收，不保证卸载）时，把停手前还没写下去的那一版补上。
    const flush = () => draftWriter.current?.flush();
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      recorderRef.current?.cancel();
    };
  }, []);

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
    setPreparing((count) => count + 1);
    try {
      const prepared = await Promise.all(files.slice(0, room).map(prepareImage));
      setImages((current) => [...current, ...prepared.map(toPicture)].slice(0, MAX_IMAGES));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法添加图片");
    } finally {
      setPreparing((count) => count - 1);
    }
  }

  // 画板里框选出来的那块，打开输入框就先放进图片列表。
  const seeded = useRef(false);
  const addImagesRef = useRef(addImages);
  useEffect(() => {
    addImagesRef.current = addImages;
  });
  useEffect(() => {
    if (seeded.current || !initialFiles?.length) return;
    seeded.current = true;
    void addImagesRef.current(initialFiles);
  }, [initialFiles]);

  const prefilled = useRef<number>(undefined);
  useEffect(() => {
    if (!prefill || prefilled.current === prefill.id) return;
    prefilled.current = prefill.id;
    // 预填的文字优先于草稿，也不写进草稿。
    setText(prefill.text);
    void addImagesRef.current(prefill.files);
  }, [prefill]);

  async function replaceImage(uid: string, file: File) {
    setPreparing((count) => count + 1);
    try {
      const prepared = toPicture(await prepareImage(file));
      setImages((current) => current.map((item) => (item.uid === uid ? prepared : item)));
      setEditing(undefined);
    } finally {
      setPreparing((count) => count - 1);
    }
  }

  async function quoteBoard() {
    if (!onQuoteBoard) return;
    setNotice(undefined);
    try {
      const file = await onQuoteBoard();
      if (file) await addImages([file]);
      else setNotice("画板里还没有内容");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法读取画板");
    }
  }

  async function startVoice() {
    // 权限弹窗期间 phase 还是 idle，再点一次不能再开一个录音。
    if (startingRef.current || recorderRef.current) return;
    startingRef.current = true;
    // 先去停朗读，再申请麦克风：免得朗读声被人声输入录进去，也免得权限弹窗期间还在响。
    onVoiceStart();
    setNotice(undefined);
    try {
      const recorder = await startRecording();
      if (!aliveRef.current) {
        // 等授权的时候组件已经卸载（比如切了会话），没人会来结束这段录音。
        recorder.cancel();
        return;
      }
      recorderRef.current = recorder;
      setSeconds(0);
      setPhase("recording");
    } catch (error) {
      setNotice(describeMicError(error));
    } finally {
      startingRef.current = false;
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
        const current = textRef.current;
        updateText(current.trim() ? `${current.trim()} ${transcript}` : transcript);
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

  // 引用和问题拼成一条消息：引用写成 `>` 引用块，模型才能看到被选中的那段内容。
  const message = outgoingMessage(quote, text);
  const canSend =
    (message !== undefined || images.length > 0) && phase === "idle" && preparing === 0;

  // 生成中也能发：交给 onSend 去先停掉当前这一轮。
  async function submit() {
    if (!canSend) return;
    const parts = images.map(toPart);
    const outgoing = message ?? "";
    updateText("");
    setImages([]);
    setNotice(undefined);
    onQuoteChange(undefined);
    if (onAutoBoard && parts.length < MAX_IMAGES) {
      try {
        const file = await onAutoBoard();
        if (file) parts.push(await prepareImage(file));
      } catch {
        // 画板没附上不能拦住这条提问。
      }
    }
    onSend(outgoing, parts);
  }

  const toolsBusy = busy || phase !== "idle";
  const current = images.find((picture) => picture.uid === editing);
  const editingPicture = current?.url ? { url: current.url, name: current.name } : undefined;
  const status = [
    phase === "recording" ? `录音中 ${formatSeconds(seconds)}，点停止结束` : undefined,
    phase === "transcribing" ? "识别中…" : undefined,
    preparing > 0 ? "正在处理图片…" : undefined,
    notice,
    busy && canSend
      ? `按 ${sendShortcut === "ctrl" ? "Ctrl+Enter" : "Enter"} 停止当前回答并发送`
      : undefined,
  ].find((line) => line !== undefined);

  return (
    <Sender
      ref={senderRef}
      value={text}
      onChange={(next) => {
        setNotice(undefined);
        updateText(next);
      }}
      onSubmit={() => void submit()}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        const modified = event.ctrlKey || event.metaKey;
        if (sendShortcut === "ctrl") {
          // Sender 遇到修饰键不会提交，所以 Ctrl/Cmd+Enter 在这里自己发；
          // 单按 Enter 返回 false，交给文本框换行。
          if (modified) {
            event.preventDefault();
            void submit();
            return;
          }
          return false;
        }
        // Sender 在生成中不提交；有内容时回车 = 停止并追问。
        if (busy && canSend && !event.shiftKey && !modified) {
          event.preventDefault();
          void submit();
          return false;
        }
      }}
      onPasteFile={(files) => {
        if (capabilities.vision) void addImages(Array.from(files));
      }}
      loading={busy}
      onCancel={onStop}
      placeholder={placeholderFor(sendShortcut)}
      autoSize={{ minRows: 1, maxRows: 6 }}
      header={
        <>
          <Sender.Header
            title="引用"
            open={Boolean(quote)}
            onOpenChange={() => {
              onQuoteChange(undefined);
              if (standaloneDraft && draftKey && text && (draftWriter.current || loadDraft(draftKey) === text)) {
                (draftWriter.current ??= createDraftWriter()).write(draftKey, text, true);
              }
            }}
          >
            <Typography.Paragraph type="secondary" className="quote-text" ellipsis={{ rows: 2 }}>
              {quote}
            </Typography.Paragraph>
          </Sender.Header>
          {capabilities.thinking && (
            <Sender.Header
              title={`深度思考：${thinkingLabel(thinking)}`}
              open={thinkingOpen}
              onOpenChange={setThinkingOpen}
            >
              <Segmented
                block
                value={thinking}
                options={THINKING_OPTIONS}
                onChange={(value) => {
                  onThinkingChange(value as ThinkingLevel);
                  setThinkingOpen(false);
                }}
              />
            </Sender.Header>
          )}
          <Sender.Header
            title={`讲解细度：${detailLabel(detail)}`}
            open={detailOpen}
            onOpenChange={setDetailOpen}
          >
            <Segmented
              block
              value={detail}
              options={DETAIL_OPTIONS}
              onChange={(value) => {
                onDetailChange(value as DetailLevel);
                setDetailOpen(false);
              }}
            />
          </Sender.Header>
          {capabilities.vision && (
            <Sender.Header
              title={`图片 ${images.length}/${MAX_IMAGES}`}
              open={images.length > 0}
              onOpenChange={() => setImages([])}
              styles={{ content: { padding: 0 } }}
              // 收起时也要留着：下面的添加按钮靠它里面的文件选择框。
              forceRender
            >
              <Attachments
                ref={attachmentsRef}
                accept="image/*"
                multiple
                maxCount={MAX_IMAGES}
                items={images}
                // 文件先压缩再放进列表，所以这里不让 Upload 自己收：整批只处理一次。
                beforeUpload={(file, batch) => {
                  if (file === batch[0]) void addImages(batch);
                  return Upload.LIST_IGNORE;
                }}
                onRemove={(removed) => {
                  setImages((current) => current.filter((item) => item.uid !== removed.uid));
                  return false;
                }}
                getDropContainer={() => senderRef.current?.nativeElement}
                placeholder={{ title: "拖到这里添加图片" }}
              />
              {images.length > 0 && (
                <div className="composer-edit-row">
                  {images.map((picture, index) => (
                    <Button
                      key={picture.uid}
                      size="small"
                      icon={<EditOutlined />}
                      onClick={() => setEditing(picture.uid)}
                    >
                      {images.length > 1 ? `编辑第 ${index + 1} 张` : "编辑图片"}
                    </Button>
                  ))}
                </div>
              )}
            </Sender.Header>
          )}
        </>
      }
      prefix={
        (
          <Flex align="center" gap={4}>
            <ToolButton
              title="下一次提问的讲解细度：速览只给结论，详解写出每一步"
              label="讲解细度"
              icon={<ReadOutlined />}
              onClick={() => setDetailOpen((open) => !open)}
            >
              {detailLabel(detail)}
            </ToolButton>
            {capabilities.thinking && (
              <ToolButton
                title="下一次提问的思考强度，越深越准，出第一个字也越慢"
                label="思考强度"
                icon={<BulbOutlined />}
                onClick={() => setThinkingOpen((open) => !open)}
              >
                {thinkingLabel(thinking)}
              </ToolButton>
            )}
            {capabilities.vision && onQuoteBoard && (
              <ToolButton
                title="把现在的画板发给模型一起看"
                label="画板"
                icon={<HighlightOutlined />}
                disabled={toolsBusy || images.length >= MAX_IMAGES}
                onClick={() => void quoteBoard()}
              >
                画板
              </ToolButton>
            )}
            {capabilities.vision && (
              <ToolButton
                title={images.length >= MAX_IMAGES ? `最多 ${MAX_IMAGES} 张图片` : "添加图片"}
                label="添加图片"
                icon={<PictureOutlined />}
                disabled={toolsBusy || images.length >= MAX_IMAGES}
                onClick={() => attachmentsRef.current?.select({ accept: "image/*", multiple: true })}
              />
            )}
          </Flex>
        )
      }
      allowSpeech={
        capabilities.stt && {
          recording: phase === "recording",
          onRecordingChange: (recording) => void (recording ? startVoice() : finishVoice()),
        }
      }
      suffix={(_, { components: { SendButton, LoadingButton, SpeechButton } }) => (
        <Flex gap={4}>
          {capabilities.stt && (
            <SpeechButton
              aria-label={phase === "recording" ? "结束录音" : "语音输入"}
              disabled={phase === "transcribing"}
            />
          )}
          {busy ? (
            <LoadingButton aria-label="停止生成" />
          ) : (
            <SendButton aria-label="发送" disabled={!canSend} />
          )}
        </Flex>
      )}
      footer={
        <>
          {status && (
            <Typography.Text
              type={phase === "recording" ? "danger" : "secondary"}
              // 录音计时每秒都变；这时不挂 live region，免得读屏一直念。其余状态（识别、图片处理、失败）要读出来。
              role={phase === "recording" ? undefined : "status"}
              aria-live={phase === "recording" ? "off" : "polite"}
            >
              {status}
            </Typography.Text>
          )}
          <ImageEditor
            picture={editingPicture}
            onCancel={() => setEditing(undefined)}
            onConfirm={(file) => replaceImage(editing ?? "", file)}
          />
        </>
      }
    />
  );
}
