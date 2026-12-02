// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { dragOffset, isHorizontalIntent, isSwipeBlocked, judgeSwipe } from "./swipe";

const line = (dx: number, dy: number, ms: number) => [
  { x: 100, y: 100, t: 0 },
  { x: 100 + dx, y: 100 + dy, t: ms },
];

describe("judgeSwipe", () => {
  it("向左划够距离是 left，向右是 right", () => {
    expect(judgeSwipe(line(-80, 4, 300))).toBe("left");
    expect(judgeSwipe(line(80, -4, 300))).toBe("right");
  });

  it("距离正好在阈值上算数，差一点不算", () => {
    expect(judgeSwipe(line(-56, 0, 400))).toBe("left");
    expect(judgeSwipe(line(-55, 0, 400))).toBe("none");
  });

  it("距离不够但速度够快也算，太短的快划不算", () => {
    expect(judgeSwipe(line(-30, 0, 50))).toBe("left");
    expect(judgeSwipe(line(-20, 0, 10))).toBe("none");
    expect(judgeSwipe(line(-30, 0, 200))).toBe("none");
  });

  it("斜着划（水平不够压过垂直）不算", () => {
    expect(judgeSwipe(line(-80, 60, 300))).toBe("none");
    expect(judgeSwipe(line(-80, 50, 300))).toBe("none");
    expect(judgeSwipe(line(-80, 49, 300))).toBe("left");
  });

  it("多指、单点、按得太久都不算", () => {
    expect(judgeSwipe(line(-80, 0, 300), 2)).toBe("none");
    expect(judgeSwipe([{ x: 0, y: 0, t: 0 }])).toBe("none");
    expect(judgeSwipe([])).toBe("none");
    expect(judgeSwipe(line(-80, 0, 900))).toBe("none");
  });

  it("只看起点和终点：中途绕一下不影响", () => {
    const samples = [
      { x: 100, y: 100, t: 0 },
      { x: 60, y: 140, t: 100 },
      { x: 20, y: 102, t: 250 },
    ];
    expect(judgeSwipe(samples)).toBe("left");
  });

  it("中途划得更远、松手回弹一点，仍按最远处算", () => {
    const samples = [
      { x: 100, y: 100, t: 0 },
      { x: 40, y: 100, t: 120 },
      { x: 70, y: 104, t: 200 },
    ];
    expect(judgeSwipe(samples)).toBe("left");
    expect(judgeSwipe([{ x: 100, y: 100, t: 0 }, { x: 70, y: 104, t: 200 }])).toBe("none");
  });

  it("锁住方向后不再因为纵向漂移判成滚动", () => {
    expect(judgeSwipe(line(-80, 60, 300))).toBe("none");
    expect(judgeSwipe(line(-80, 60, 300), 1, undefined, "left")).toBe("left");
    expect(judgeSwipe(line(80, 0, 300), 1, undefined, "left")).toBe("none");
  });

  it("时间戳相同（一次性事件）按速度无穷大处理，距离仍要够", () => {
    expect(judgeSwipe(line(-30, 0, 0))).toBe("left");
    expect(judgeSwipe(line(-10, 0, 0))).toBe("none");
  });
});

describe("跟手", () => {
  it("横向意图：位移 ≥10 且明显横着", () => {
    expect(isHorizontalIntent(-12, 3)).toBe(true);
    expect(isHorizontalIntent(-9, 0)).toBe(false);
    expect(isHorizontalIntent(-20, 15)).toBe(true);
    expect(isHorizontalIntent(-20, 20)).toBe(false);
  });

  it("位移有阻尼和上限，方向不变", () => {
    expect(dragOffset(-100)).toBeCloseTo(-55);
    expect(dragOffset(100)).toBeCloseTo(55);
    expect(dragOffset(-1000)).toBe(-96);
    expect(dragOffset(0)).toBe(0);
  });
});

describe("isSwipeBlocked", () => {
  function build(html: string) {
    const boundary = document.createElement("div");
    boundary.innerHTML = html;
    document.body.append(boundary);
    return boundary;
  }

  it("输入框、代码块、公式、图片、标了 data-no-swipe 的区域不翻页", () => {
    const boundary = build(
      '<textarea id="t"></textarea><pre><code id="c">x</code></pre><span class="katex"><b id="k">1</b></span><img id="i"/><div data-no-swipe><p id="n">a</p></div><p id="ok">正文</p>',
    );
    const at = (id: string) => boundary.querySelector(`#${id}`);
    expect(isSwipeBlocked(at("t"), boundary)).toBe(true);
    expect(isSwipeBlocked(at("c"), boundary)).toBe(true);
    expect(isSwipeBlocked(at("k"), boundary)).toBe(true);
    expect(isSwipeBlocked(at("i"), boundary)).toBe(true);
    expect(isSwipeBlocked(at("n"), boundary)).toBe(true);
    expect(isSwipeBlocked(at("ok"), boundary)).toBe(false);
    boundary.remove();
  });

  it("起点在能横向滚动的容器里不翻页", () => {
    const boundary = build('<div id="scroller" style="overflow-x:auto"><span id="in">内容</span></div>');
    const scroller = boundary.querySelector<HTMLElement>("#scroller")!;
    Object.defineProperty(scroller, "scrollWidth", { value: 500, configurable: true });
    Object.defineProperty(scroller, "clientWidth", { value: 200, configurable: true });
    expect(isSwipeBlocked(boundary.querySelector("#in"), boundary)).toBe(true);
    Object.defineProperty(scroller, "scrollWidth", { value: 200, configurable: true });
    expect(isSwipeBlocked(boundary.querySelector("#in"), boundary)).toBe(false);
    boundary.remove();
  });

  it("边界外的元素不算：被 data-no-swipe 包着的整块手势区照样能翻", () => {
    const outer = document.createElement("div");
    outer.setAttribute("data-no-swipe", "");
    const boundary = document.createElement("div");
    boundary.innerHTML = "<p id='p'>正文</p>";
    outer.append(boundary);
    document.body.append(outer);
    expect(isSwipeBlocked(boundary.querySelector("#p"), boundary)).toBe(false);
    outer.remove();
  });

  it("没有目标元素时不拦", () => {
    expect(isSwipeBlocked(null, document.body)).toBe(false);
  });
});
