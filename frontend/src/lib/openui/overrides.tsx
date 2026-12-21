import { defineComponent } from "@openuidev/react-lang";
import { Callout as CalloutView, Steps as StepsView, StepsItem as StepsItemView, TextContentWrapper } from "@openuidev/react-ui";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { z } from "zod/v4";

/**
 * 上游的 Callout / Steps 用不带公式的 Markdown 渲染正文，只有 TextContent 认 $$公式$$。
 * 解题步骤和易错提醒恰好最常带公式，所以这两个换成同一个带 KaTeX 的渲染器。
 */
export const Callout = defineComponent({
  name: "Callout",
  props: z.object({
    variant: z.enum(["info", "warning", "error", "success", "neutral"]),
    title: z.string(),
    description: z.string(),
  }),
  description: "Callout banner. The description is Markdown and may contain $$formulas$$.",
  component: ({ props }) => (
    <CalloutView
      variant={props.variant === "error" ? "warning" : props.variant}
      title={props.title}
      description={<TextContentWrapper textMarkdown={props.description} />}
    />
  ),
});

export const Steps = defineComponent({
  name: "Steps",
  props: z.object({ items: z.array(openuiLibrary.components.StepsItem.ref) }),
  description: "Step-by-step guide. Each step's details is Markdown and may contain $$formulas$$.",
  component: ({ props }) => (
    <StepsView>
      {(props.items ?? []).map((item, index) => (
        <StepsItemView
          key={index}
          number={index + 1}
          title={item.props.title}
          details={<TextContentWrapper textMarkdown={String(item.props.details)} />}
        />
      ))}
    </StepsView>
  ),
});
