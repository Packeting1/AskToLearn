import type { BoardReferenceInfo } from "../lib/boardReference";
import { Markdown } from "./Markdown";

interface BoardReferenceProps {
  open: boolean;
  reference?: BoardReferenceInfo;
}

/** 全屏写题时看不到对话，这里放一份只读的题干参照；默认折叠，展开占画布最多三成高。 */
export function BoardReference({ open, reference }: BoardReferenceProps) {
  if (!open) return null;
  return (
    <section className="board-reference" aria-label="题目参照">
      {reference ? (
        <>
          {reference.image && <img src={reference.image} alt="题目图片" />}
          {reference.text && <Markdown final>{reference.text}</Markdown>}
        </>
      ) : (
        <p className="board-reference-empty">这里还没有题目：问 AI 一道题或问个问题，再回来看参照。</p>
      )}
    </section>
  );
}
