// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Loading, LoadingBlock, LoadingCover, LoadingInline, Skeleton, SkeletonGroup } from "./Loading";

describe("加载占位", () => {
  it("菊花有 12 根辐条，对读屏隐藏", () => {
    const html = renderToStaticMarkup(<Loading size={20} />);
    expect(html.match(/<i /g)).toHaveLength(12);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("--loading-size:20px");
  });

  it("没写说明时给读屏一句「加载中」，写了就显示说明", () => {
    expect(renderToStaticMarkup(<LoadingBlock />)).toContain("加载中");
    const labeled = renderToStaticMarkup(<LoadingBlock label="正在取题" />);
    expect(labeled).toContain("正在取题");
    expect(labeled).not.toContain("加载中");
  });

  it("盖层和行内提示都是 status", () => {
    expect(renderToStaticMarkup(<LoadingCover label="更新中" />)).toContain('role="status"');
    expect(renderToStaticMarkup(<LoadingInline>处理图片</LoadingInline>)).toContain("处理图片");
  });

  it("骨架组标 aria-busy，骨架条对读屏隐藏", () => {
    const html = renderToStaticMarkup(
      <SkeletonGroup label="规律加载中">
        <Skeleton width={80} shape="pill" />
      </SkeletonGroup>,
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-label="规律加载中"');
    expect(html).toContain("skeleton-pill");
  });
});
