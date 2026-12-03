import { DeleteOutlined } from "@ant-design/icons";
import { Button, Input, Popconfirm, Segmented, Select } from "antd";
import { useRef, useState } from "react";

import {
  type Note,
  type NoteKind,
  NOTE_KINDS,
  addNote,
  clearNotes,
  deleteNote,
  updateNote,
} from "../../lib/learning";
import { InlineEdit } from "../LearningControls";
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
  /** 正在写的操作：按钮转圈，并挡住同一行的第二次提交。 */
  const [busy, setBusy] = useState<string | number>();
  const busyRef = useRef<string | number>(undefined);

  const matching = filter === "all" ? notes : notes.filter((note) => note.kind === filter);
  const shown = all ? matching : matching.slice(0, PREVIEW);

  async function run(id: string | number, action: () => Promise<unknown>) {
    // ref 挡住同一帧里的第二次点击；state 只负责界面。
    if (busyRef.current) return;
    busyRef.current = id;
    setBusy(id);
    try {
      await change(action);
    } finally {
      busyRef.current = undefined;
      setBusy(undefined);
    }
  }

  function add() {
    const text = draft.trim();
    if (!text || busyRef.current) return;
    setDraft("");
    void run("add", () => addNote(text, kind));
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
            onConfirm={() => void run("clear", clearNotes)}
          >
            <Button
              type="text"
              size="small"
              danger
              loading={busy === "clear"}
              disabled={busy !== undefined && busy !== "clear"}
            >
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
          disabled={busy !== undefined}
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
                disabled={busy !== undefined}
                onChange={(next) => void run(note.id, () => updateNote(note.id, note.text, next))}
                options={NOTE_KINDS.map(({ kind: value, label }) => ({ value, label }))}
                aria-label={`分类：${note.text}`}
              />
              <Popconfirm
                title="删除这条笔记？"
                okText="删除"
                okButtonProps={{ danger: true }}
                cancelText="取消"
                onConfirm={() => void run(note.id, () => deleteNote(note.id))}
              >
                <Button
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  aria-label={`删除笔记：${note.text}`}
                  loading={busy === note.id}
                  disabled={busy !== undefined && busy !== note.id}
                />
              </Popconfirm>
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
          disabled={busy !== undefined}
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
        <Button
          onClick={add}
          disabled={!draft.trim() || busy !== undefined}
          loading={busy === "add"}
        >
          添加
        </Button>
      </div>
    </SettingsSection>
  );
}
