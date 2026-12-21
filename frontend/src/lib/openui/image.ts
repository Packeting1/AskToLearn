import { library } from "@openuidev/intelligent-ui-library";
import type { ComponentRenderer } from "@openuidev/react-lang";
import { defineComponent } from "@openuidev/react-lang";
import { createContext, createElement, useContext } from "react";

const NONE: ReadonlySet<string> = new Set();

/**
 * 这条回答里工具结果出现过的地址。没套 Provider 时是空集：生成式界面自己发不了请求，
 * 单测和临时渲染也不会碰到任意网址。
 */
export const ImageSourcesContext = createContext<ReadonlySet<string>>(NONE);

const base = library.components["Image"];

const SourcedImage: ComponentRenderer<{ src: string }> = (render) => {
  const sources = useContext(ImageSourcesContext);
  return sources.has(render.props.src) ? createElement(base.component, render) : null;
};

/**
 * 换掉库里的 Image：地址不在工具结果里就不渲染（连请求都不发）。
 * 提示词只说了「别编地址」，直接在代码上卡住来源，模型写错也只是少一张图。
 */
export const sourcedImage = defineComponent({
  name: "Image",
  props: base.props,
  description:
    "Photo from an image URL that a web search or fetch result returned: copy it from the tool output. Any other address is dropped (the app shows nothing), so never write one you made up or that the student typed. If it fails to load, an empty photo placeholder shows. aspectRatio is 0.2 to 5 (default 1.5).",
  component: SourcedImage,
});
