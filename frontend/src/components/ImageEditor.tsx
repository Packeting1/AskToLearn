import { RotateLeftOutlined, RotateRightOutlined, UndoOutlined } from "@ant-design/icons";
import { Button, Modal } from "antd";
import { type PointerEvent, useEffect, useRef, useState } from "react";

import { LoadingBlock } from "./Loading";
import "../styles/image-editor.css";
import {
  FULL_RECT,
  type Handle,
  type Rect,
  cropPixels,
  dragRect,
  rotateRect,
  rotatedSize,
} from "../lib/imageEdit";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const EXPORT_QUALITY = 0.92;

export interface EditablePicture {
  url: string;
  name: string;
}

interface ImageEditorProps {
  /** 要编辑的图片；不传就是关着。 */
  picture?: EditablePicture;
  onCancel: () => void;
  /** 拿到裁剪、旋转后的新图（还没压缩，由调用方走 prepareImage）。 */
  onConfirm: (file: File) => void | Promise<void>;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("无法读取这张图片"));
    image.src = url;
  });
}

/** 把图片顺时针转 `turns` 个 90° 画到 canvas 上，canvas 的尺寸就是转完的尺寸。 */
function drawRotated(canvas: HTMLCanvasElement, image: HTMLImageElement, turns: number) {
  const { width, height } = rotatedSize(image.naturalWidth, image.naturalHeight, turns);
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.translate(width / 2, height / 2);
  context.rotate((turns * Math.PI) / 2);
  context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
}

function Editor({ picture, onCancel, onConfirm }: Required<ImageEditorProps>) {
  const [image, setImage] = useState<HTMLImageElement>();
  const [error, setError] = useState<string>();
  const [turns, setTurns] = useState(0);
  const [rect, setRect] = useState<Rect>(FULL_RECT);
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);
  const drag = useRef<{
    pointerId: number;
    handle: Handle;
    start: Rect;
    x: number;
    y: number;
  }>(null);

  useEffect(() => {
    let alive = true;
    loadImage(picture.url).then(
      (loaded) => alive && setImage(loaded),
      (failure: Error) => alive && setError(failure.message),
    );
    return () => {
      alive = false;
    };
  }, [picture.url]);

  useEffect(() => {
    if (image && canvasRef.current) drawRotated(canvasRef.current, image, turns);
  }, [image, turns]);

  function rotate(direction: 1 | -1) {
    if (savingRef.current) return;
    setTurns((current) => (current + direction + 4) % 4);
    setRect((current) => rotateRect(current, direction));
  }

  function reset() {
    if (savingRef.current) return;
    setTurns(0);
    setRect(FULL_RECT);
  }

  // 整个裁剪框只挂一组指针事件：按在手柄上拖边 / 角，按在框里拖整块。
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    // 多指时只认第一根手指，第二根落下不能让裁剪框跳位。
    if (drag.current) return;
    const target = (event.target as HTMLElement).dataset.handle as Handle | undefined;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      handle: target ?? "move",
      start: rect,
      x: event.clientX,
      y: event.clientY,
    };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    const bounds = stageRef.current?.getBoundingClientRect();
    if (!active || active.pointerId !== event.pointerId) return;
    if (!bounds || bounds.width === 0 || bounds.height === 0) return;
    setRect(
      dragRect(
        active.start,
        active.handle,
        (event.clientX - active.x) / bounds.width,
        (event.clientY - active.y) / bounds.height,
      ),
    );
  }

  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
  }

  async function confirm() {
    const source = canvasRef.current;
    if (!source || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const { sx, sy, sw, sh } = cropPixels(rect, source.width, source.height);
      const output = document.createElement("canvas");
      output.width = sw;
      output.height = sh;
      output.getContext("2d")?.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
      const blob = await new Promise<Blob | null>((resolve) =>
        output.toBlob(resolve, "image/jpeg", EXPORT_QUALITY),
      );
      if (!blob) throw new Error("无法处理图片");
      await onConfirm(new File([blob], picture.name, { type: "image/jpeg" }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "无法处理图片");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const ready = image !== undefined;

  return (
    <>
      <div className="image-editor-body">
        {error && !ready && <p className="image-editor-error">{error}</p>}
        {!ready && !error && <LoadingBlock label="正在打开图片" />}
        {ready && (
          <div ref={stageRef} className="image-editor-stage">
            <canvas ref={canvasRef} />
            <div className="image-editor-dim" aria-hidden="true">
              <div
                className="image-editor-window"
                style={{
                  left: `${rect.x * 100}%`,
                  top: `${rect.y * 100}%`,
                  width: `${rect.w * 100}%`,
                  height: `${rect.h * 100}%`,
                }}
              />
            </div>
            <div
              className="image-editor-crop"
              role="group"
              aria-label="裁剪范围，拖动边角调整"
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.w * 100}%`,
                height: `${rect.h * 100}%`,
              }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onLostPointerCapture={onPointerEnd}
            >
              {HANDLES.map((handle) => (
                <span key={handle} className={`image-editor-handle image-editor-handle-${handle}`} data-handle={handle} />
              ))}
            </div>
          </div>
        )}
        {error && ready && <p className="image-editor-error">{error}</p>}
      </div>
      <div className="image-editor-actions">
        <div className="image-editor-tools">
          <Button
            aria-label="向左转 90 度"
            icon={<RotateLeftOutlined />}
            disabled={!ready || saving}
            onClick={() => rotate(-1)}
          />
          <Button
            aria-label="向右转 90 度"
            icon={<RotateRightOutlined />}
            disabled={!ready || saving}
            onClick={() => rotate(1)}
          />
          <Button icon={<UndoOutlined />} disabled={!ready || saving} onClick={reset}>
            重置
          </Button>
        </div>
        <div className="image-editor-tools">
          <Button disabled={saving} onClick={onCancel}>
            取消
          </Button>
          <Button type="primary" disabled={!ready} loading={saving} onClick={() => void confirm()}>
            确定
          </Button>
        </div>
      </div>
    </>
  );
}

export function ImageEditor({ picture, onCancel, onConfirm }: ImageEditorProps) {
  return (
    <Modal
      open={picture !== undefined}
      title="编辑图片"
      footer={null}
      centered
      destroyOnHidden
      mask={{ closable: false }}
      width="min(720px, calc(100vw - 24px))"
      className="image-editor-modal"
      onCancel={onCancel}
    >
      {picture && <Editor key={picture.url} picture={picture} onCancel={onCancel} onConfirm={onConfirm} />}
    </Modal>
  );
}
