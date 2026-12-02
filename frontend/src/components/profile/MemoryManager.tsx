import { Button, Input, Popconfirm, Segmented, Select } from "antd";
import { useState } from "react";

import {
  type Note,
  type NoteKind,
  NOTE_KINDS,
  addNote,
  clearNotes,
  deleteNote,
  updateNote,
} from "../../lib/learning";
import { DeleteButton, InlineEdit } from "../LearningControls";
import { SettingsSection } from "../settings/Rows";

/** 和后端 `MAX_NOTE_CHARS` 一致。 */
const NOTE_MAX = 500;

/** 记忆条目多了就先露出这么多条，免得资料页一路堆到底。 */
const PREVIEW = 6;

type Filter = NoteKind | "all";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "全部" },
  ...NOTE_KINDS.map(({ kind, label }) => ({ value: kind, label })),
];

interface MemoryManagerProps {
  notes: Note[];
  /** 执行一次修改，之后刷新；失败由调用方提示。 */
  change: (action: () => Promise<unknown>) => Promise<void>;
}

/** 「AI 的记忆」：全部笔记按种类筛选，可改、可删、可加、可清空。 */
export function MemoryManager({ notes, change }: MemoryManagerProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const [draft, setDraft] = useState("");
  const [kind, setKind] = useState<NoteKind>("other");

  const [all, setAll] = useState(false);

  const matching = filter === "all" ? notes : notes.filter((note) => note.kind === filter);
  const shown = all ? matching : matching.slice(0, PREVIEW);

  function add() {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    void change(() => addNote(text, kind));
  }

  return (
    <SettingsSection
      title="AI 的记忆"
      head={
        notes.length > 0 ? (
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
        ) : undefined
      }
      footer="AI 只在聊天里自己记，网页和搜索到的内容不记。这里删掉它就忘了。"
    >
      <div className="memory-filter">
        <Segmented
          block
          aria-label="按种类筛选笔记"
          value={filter}
          options={FILTERS}
          onChange={(value) => setFilter(value as Filter)}
        />
      </div>
      {shown.length === 0 ? (
        <p className="settings-footnote">
          {notes.length === 0 ? "AI 还没有记下什么，你也可以自己加一条。" : "这个分类下还没有笔记。"}
        </p>
      ) : (
        <div className="settings-group">
          {shown.map((note) => (
            <div key={note.id} className="settings-fact memory-fact">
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
                options={NOTE_KINDS.map(({ kind: value, label }) => ({ value, label }))}
                aria-label={`分类：${note.text}`}
              />
              <DeleteButton
                label={`删除笔记：${note.text}`}
                title="删除这条笔记？"
                onConfirm={() => void change(() => deleteNote(note.id))}
              />
            </div>
          ))}
        </div>
      )}
      {matching.length > PREVIEW && (
        <Button type="link" className="memory-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "收起" : `查看全部 ${matching.length} 条`}
        </Button>
      )}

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
    </SettingsSection>
  );
}
