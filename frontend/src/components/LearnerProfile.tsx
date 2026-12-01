import { Button, Input, Popconfirm, Select } from "antd";
import { useState } from "react";

import {
  type Note,
  type NoteKind,
  NOTE_KINDS,
  type ProfileItem,
  addNote,
  clearNotes,
  deleteNote,
  saveProfile,
  updateNote,
} from "../lib/learning";
import { DeleteButton, InlineEdit } from "./LearningControls";

/** 和后端 `MAX_PROFILE_CHARS`、`MAX_NOTE_CHARS` 一致，超了后端会拒绝。 */
const PROFILE_MAX = 200;
const NOTE_MAX = 500;

interface LearnerProfileProps {
  profile: ProfileItem[];
  notes: Note[];
  /** 执行一次修改，之后刷新；失败由调用方提示。 */
  change: (action: () => Promise<unknown>) => Promise<void>;
}

/** "AI 了解到的你"：画像七项和笔记，学生看得见、改得了。 */
export function LearnerProfile({ profile, notes, change }: LearnerProfileProps) {
  const [draft, setDraft] = useState("");
  const [kind, setKind] = useState<NoteKind>("other");

  function add() {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    void change(() => addNote(text, kind));
  }

  return (
    <section className="learning-section">
      <h3 className="learning-heading">AI 了解到的你</h3>
      <ul className="learner-list">
        {profile.map((item) => (
          <li key={item.key} className="learner-row">
            <span className="learner-label">{item.label}</span>
            <InlineEdit
              value={item.value ?? ""}
              placeholder="还不知道"
              maxLength={PROFILE_MAX}
              label={item.label}
              onSave={(value) => void change(() => saveProfile(item.key, value))}
            />
          </li>
        ))}
      </ul>

      <div className="learning-subhead">
        <h4>笔记</h4>
        {notes.length > 0 && (
          <Popconfirm
            title="清空全部笔记？"
            description="AI 记住的这些事会全部忘掉。"
            okText="清空"
            okButtonProps={{ danger: true }}
            cancelText="取消"
            onConfirm={() => void change(clearNotes)}
          >
            <Button type="text" size="small" danger>
              清空全部
            </Button>
          </Popconfirm>
        )}
      </div>
      {NOTE_KINDS.map(({ kind: group, label }) => {
        const items = notes.filter((note) => note.kind === group);
        if (items.length === 0) return null;
        return (
          <div key={group} className="note-group" data-kind={group}>
            <div className="note-group-title">{label}</div>
            <ul className="learner-list">
              {items.map((note) => (
                <li key={note.id} className="learner-row">
                  <InlineEdit
                    value={note.text}
                    placeholder=""
                    maxLength={NOTE_MAX}
                    label={`笔记：${note.text}`}
                    onSave={(text) => text && void change(() => updateNote(note.id, text))}
                  />
                  <Select
                    className="note-kind"
                    size="small"
                    value={note.kind}
                    onChange={(next) => void change(() => updateNote(note.id, note.text, next))}
                    options={NOTE_KINDS.map(({ kind: value, label: name }) => ({ value, label: name }))}
                    aria-label={`分类：${note.text}`}
                  />
                  <DeleteButton
                    label={`删除笔记：${note.text}`}
                    title="删除这条笔记？"
                    onConfirm={() => void change(() => deleteNote(note.id))}
                  />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {notes.length === 0 && <p className="learning-hint">AI 还没有记下什么，你也可以自己加一条。</p>}

      <div className="note-add">
        <Select
          value={kind}
          onChange={setKind}
          options={NOTE_KINDS.map(({ kind: value, label }) => ({ value, label }))}
          aria-label="笔记类型"
        />
        <Input
          aria-label="新笔记"
          value={draft}
          maxLength={NOTE_MAX}
          placeholder="加一条想让 AI 记住的事"
          onChange={(event) => setDraft(event.target.value)}
          onPressEnter={add}
        />
        <Button onClick={add} disabled={!draft.trim()}>
          添加
        </Button>
      </div>
    </section>
  );
}
