import { StudyDate } from "./StudyDate";
import { CalendarOutlined } from "@ant-design/icons";
import { Alert, Button, Input } from "antd";
import { useRef, useState } from "react";

import type { Drill } from "../lib/drills";
import { localDate, PLAN_TEXT_MAX, scheduleReview } from "../lib/plan";

function tomorrow() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return localDate(date);
}

export function DrillPlan({ report, onChanged }: { report: Drill; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [day, setDay] = useState(tomorrow);
  const [text, setText] = useState(() => {
    const task = `${report.topic} · ${report.next_step}`.replace(/\s+/g, " ").trim();
    return Array.from(task).length <= PLAN_TEXT_MAX ? task : `复习${report.topic}，独立完成一道迁移题并核对关键条件`;
  });
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const length = Array.from(text).length;
  const invalid = !text.trim() || length > PLAN_TEXT_MAX || !day || day < localDate();

  async function save() {
    if (pending.current || invalid) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const item = await scheduleReview(day, text);
      setSaved(`${item.day} · ${item.done ? "计划已完成" : "已在日计划中"}`);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "未能保存计划，请重试");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (saved) return <div role="status"><strong>{saved}</strong><p>{text.trim()}</p></div>;
  if (!editing) return <Button icon={<CalendarOutlined />} onClick={() => setEditing(true)}>加入日计划</Button>;
  return <section className="drill-plan" aria-label="安排下次复习">
    <div className="drill-actions">
      <label htmlFor="drill-plan-day">复习日期</label>
      <StudyDate label="复习日期" id="drill-plan-day" min={localDate()} disabled={busy} value={day} onChange={setDay} />
    </div>
    <Input.TextArea aria-label="复习任务" value={text} disabled={busy} autoSize={{ minRows: 2, maxRows: 5 }}
      onChange={(event) => setText(event.target.value)} />
    <small>{length} / {PLAN_TEXT_MAX} 字 · 可在「学习 → 计划」修改或删除</small>
    {error && <Alert type="error" title={error} />}
    <div className="drill-actions">
      <Button type="text" disabled={busy} onClick={() => setEditing(false)}>取消</Button>
      <Button type="primary" disabled={busy || invalid} onClick={() => void save()}>{busy ? "正在保存" : "确认加入"}</Button>
    </div>
  </section>;
}
