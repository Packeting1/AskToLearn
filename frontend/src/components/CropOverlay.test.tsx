// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CropOverlay } from "./CropOverlay";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let host: HTMLElement;
let root: Root;

function point(type: string, id: number, x: number, y: number) {
  act(() => {
    const overlay = host.querySelector(".crop-overlay");
    overlay?.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: "touch",
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

const cropRect = () => host.querySelector<HTMLElement>(".crop-rect");

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("CropOverlay", () => {
  it("只认第一根手指：第二根落下和移动都不会把框拉走", () => {
    const onCrop = vi.fn();
    act(() => root.render(<CropOverlay onCrop={onCrop} />));
    const overlay = host.querySelector<HTMLElement>(".crop-overlay")!;
    Object.defineProperty(overlay, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        left: 0,
        top: 0,
        width: 200,
        height: 200,
        right: 200,
        bottom: 200,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    });

    point("pointerdown", 1, 10, 10);
    point("pointerdown", 2, 120, 120);
    point("pointermove", 2, 150, 150);
    expect(cropRect()).toBeNull();

    point("pointermove", 1, 60, 60);
    expect(cropRect()?.style.width).toBe("50px");
    expect(cropRect()?.style.height).toBe("50px");

    point("pointerup", 1, 70, 70);
    expect(onCrop).toHaveBeenCalledWith({
      x: 10,
      y: 10,
      width: 60,
      height: 60,
    });
  });

  it("太小的一块不交给调用方；取消会清掉正在拉的框", () => {
    const onCrop = vi.fn();
    act(() => root.render(<CropOverlay onCrop={onCrop} />));
    const overlay = host.querySelector<HTMLElement>(".crop-overlay")!;
    Object.defineProperty(overlay, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        left: 0,
        top: 0,
        width: 200,
        height: 200,
        right: 200,
        bottom: 200,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    });

    point("pointerdown", 1, 10, 10);
    point("pointermove", 1, 18, 18);
    point("pointerup", 1, 18, 18);
    expect(onCrop).not.toHaveBeenCalled();

    point("pointerdown", 1, 10, 10);
    point("pointermove", 1, 80, 80);
    expect(cropRect()).not.toBeNull();
    point("pointercancel", 1, 80, 80);
    expect(cropRect()).toBeNull();
  });
});
