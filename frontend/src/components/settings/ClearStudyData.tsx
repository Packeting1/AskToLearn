import { Alert, App, Checkbox, Modal, Space } from "antd";
import { useState } from "react";
import { backendRequest, call } from "../../lib/http";

const categories = {
  learning: "学情（掌握度、复习安排、作答及短练记录）",
  mistakes: "错题本（含已解决）",
  plan: "计划（日计划和月目标）",
};
const keys = Object.keys(categories) as (keyof typeof categories)[];

export function ClearStudyData({ onClose, onCleared }: { onClose: () => void; onCleared?: () => void }) {
  const { message } = App.useApp();
  const [selected, setSelected] = useState<typeof keys>([]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function submit() {
    if (!selected.length || busy) return;
    if (!confirm) return setConfirm(true);
    setFailed(false);
    setBusy(true);
    try {
      await call(backendRequest, "/learning/clear", "POST", { categories: selected });
      onCleared?.();
      onClose();
      void message.success("已清除所选学习数据");
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }
  return <Modal open width={440} title={confirm ? "确认永久删除？" : "清除学习数据"}
    onCancel={() => {
      if (busy) return;
      if (confirm) { setFailed(false); setConfirm(false); }
      else onClose();
    }} closable={!busy}
    cancelText={confirm ? "返回选择" : "取消"} cancelButtonProps={{ disabled: busy }}
    okText={confirm ? "永久删除" : "下一步"} onOk={() => void submit()} confirmLoading={busy}
    okButtonProps={{ danger: confirm, disabled: !selected.length }}>
    <Space className="study-clear-options" orientation="vertical" size={4}>
      {confirm ? <Alert type="warning" showIcon title="操作无法撤销，会影响连接此服务器的所有设备。" /> :
        <Checkbox checked={selected.length === keys.length} indeterminate={!!selected.length && selected.length < keys.length}
          onChange={(e) => setSelected(e.target.checked ? keys : [])}>全选</Checkbox>}
      {(confirm ? selected : keys).map((key) => confirm ? <div key={key}>{categories[key]}</div> :
        <Checkbox key={key} checked={selected.includes(key)} onChange={(e) => setSelected(e.target.checked
          ? [...selected, key] : selected.filter(k => k !== key))}>{categories[key]}</Checkbox>)}
      <p className="study-clear-note">保留未选项目、会话、收藏、个人资料、AI 记忆、题库作答存档和模拟考试。</p>
      {failed && <Alert type="error" title="未能确认清除结果，请检查连接后重试。" />}
    </Space>
  </Modal>;
}
