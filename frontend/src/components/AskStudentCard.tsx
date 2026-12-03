import { Button, Input } from "antd";
import { useState } from "react";

import { useOptionColumns } from "../hooks/useOptionColumns";
import { type AskOutput, parseAsk } from "../lib/clientTools";
import type { ToolCall } from "../lib/messages";
import { Markdown } from "./Markdown";

interface AskStudentCardProps {
  tool: ToolCall;
  onAnswer: (output: AskOutput) => void;
}

/** 停靠在输入框上方的小弹窗：AI 想了解学生的某件事。学生可以点选项、写几个字，或者以后再说。 */
export function AskStudentCard({ tool, onAnswer }: AskStudentCardProps) {
  const [text, setText] = useState("");
  const ask = parseAsk(tool.input);
  // 选项短就并排，长就一行一个；列数只取能整除选项数的值。
  const {
    ref: optionsRef,
    columns: optionColumns,
    style: optionStyle,
  } = useOptionColumns(ask?.options ?? [], { extra: 36 });
  if (!ask) return null;

  const submitText = () => {
    const value = text.trim();
    if (value) onAnswer({ text: value });
  };

  return (
    <section className="ask-card" aria-label="AI 想了解你">
      <div className="ask-question">
        <Markdown final>{ask.question}</Markdown>
      </div>
      {ask.options.length > 0 && (
        <div
          ref={optionsRef}
          className={`ask-options${optionColumns > 1 ? " is-grid" : ""}`}
          style={optionStyle}
        >
          {ask.options.map((option, index) => (
            <Button key={index} autoInsertSpace={false} onClick={() => onAnswer({ choice: index })}>
              {option}
            </Button>
          ))}
        </div>
      )}
      {ask.allowText && (
        <div className="ask-text">
          <Input
            value={text}
            placeholder="写几个字"
            maxLength={200}
            onChange={(event) => setText(event.target.value)}
            onPressEnter={(event) => {
              if (!event.nativeEvent.isComposing) submitText();
            }}
          />
          <Button type="primary" disabled={!text.trim()} onClick={submitText}>
            提交
          </Button>
        </div>
      )}
      <Button className="ask-later" type="text" size="small" onClick={() => onAnswer({ skipped: true })}>
        以后再说
      </Button>
    </section>
  );
}
