/** 顶栏下方的一行老师提示：学生可以拿去问 AI，也可以直接关掉。
 *
 * 只消费 `useTeacher`，不自己发请求，也不抢焦点。
 */

import { BulbOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useState } from "react";

import { useTeacher } from "../hooks/useTeacher";
import "../styles/teacher-notice.css";

export function TeacherNotice() {
  const { notice, onAsk, dismissNotice } = useTeacher();
  /** 已经问过的提示不再显示；这一步不需要写进 24 小时关闭记录。 */
  const [asked, setAsked] = useState<string>();

  if (!notice || notice.key === asked) return null;

  const key = notice.key;
  const ask = () => {
    setAsked(key);
    onAsk(notice.hint);
  };

  return (
    <section
      className="teacher-notice"
      role="status"
      aria-live="polite"
      aria-label="老师的提示"
    >
      <BulbOutlined className="teacher-notice-icon" aria-hidden />
      <p className="teacher-notice-hint">{notice.hint}</p>
      <div className="teacher-notice-actions">
        <Button type="text" size="small" className="teacher-notice-ask" onClick={ask}>
          问问 AI
        </Button>
        <Button type="text" size="small" className="teacher-notice-dismiss" onClick={dismissNotice}>
          知道了
        </Button>
      </div>
    </section>
  );
}
