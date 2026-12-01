import { Button, Input } from "antd";
import { useState } from "react";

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
        <div className="ask-options">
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
