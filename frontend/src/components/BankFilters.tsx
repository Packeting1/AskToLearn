import { DownOutlined } from "@ant-design/icons";
import { Segmented, Select } from "antd";
import type { ReactNode } from "react";

import { type BankPaper, KINDS, SUBJECTS, type Subject } from "../lib/bank";
import { type ChapterTopics, TOPIC_LIMIT, UNCHAPTERED_LABEL, topicGroups } from "../lib/bankStats";
import { BottomSheet } from "./BottomSheet";
import { ChipGroup } from "./ChipGroup";

export interface BankFilterState {
  subject: Subject;
  year?: number;
  kind?: string;
  topic?: string;
}

interface Props extends BankFilterState {
  papers?: BankPaper[];
  topics?: ChapterTopics[];
  onSubject: (value: Subject) => void;
  onYear: (value: number | undefined) => void;
  onKind: (value: string | undefined) => void;
  onTopic: (value: string | undefined) => void;
  /** 窄窗口（手机）：筛选收成一行摘要，点开在底部面板里选。 */
  compact: boolean;
  /** 搜索框：宽屏夹在科目和筛选之间，窄屏跟在摘要后面。 */
  search: ReactNode;
  sheetOpen: boolean;
  onSheetOpen: (open: boolean) => void;
}

const ALL = "";

function summary({ subject, year, kind, topic }: BankFilterState): string[] {
  const subjectLabel = SUBJECTS.find((item) => item.id === subject)?.label ?? subject;
  const kindLabel = KINDS[subject].find((item) => item.id === kind)?.label;
  return [subjectLabel, year ? `${year} 年` : "全部年份", kindLabel ?? "全部题型", topic ?? "全部考点"];
}

/** 练习页的筛选：宽屏是科目分段加三个下拉；手机上是一行摘要，点开在底部面板里用胶囊选。 */
export function BankFilters(props: Props) {
  const { subject, year, kind, topic, papers, topics, compact, search } = props;
  const chips = (list: { value: string; label: string }[]) => [{ value: ALL, label: "全部" }, ...list];

  if (!compact) {
    return (
      <>
        <Segmented
          block
          value={subject}
          onChange={(value) => props.onSubject(value as Subject)}
          options={SUBJECTS.map((item) => ({ label: item.label, value: item.id }))}
        />
        {search}
        <div className="bank-filter-row">
          <Select<number>
            allowClear
            placeholder="年份"
            aria-label="年份"
            value={year}
            onChange={(value) => props.onYear(value)}
            options={(papers ?? []).map((item) => ({ label: String(item.year), value: item.year }))}
          />
          <Select<string>
            allowClear
            placeholder="题型"
            aria-label="题型"
            value={kind}
            onChange={(value) => props.onKind(value)}
            options={KINDS[subject]}
          />
          <Select<string>
            allowClear
            showSearch
            placeholder="考点"
            aria-label="考点"
            value={topic}
            onChange={(value) => props.onTopic(value)}
            options={topicGroups(topics ?? [])}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <button type="button" className="bank-filter-summary" aria-haspopup="dialog" onClick={() => props.onSheetOpen(true)}>
        <span className="bank-filter-parts">
          {summary(props).map((part, index) => (
            <span key={index} className={index > 0 && part.startsWith("全部") ? "is-unset" : undefined}>
              {part}
            </span>
          ))}
        </span>
        <DownOutlined aria-hidden="true" />
      </button>
      {search}
      <BottomSheet open={props.sheetOpen} onClose={() => props.onSheetOpen(false)} title="筛选真题">
        <section className="sheet-section">
          <h4>科目</h4>
          <ChipGroup
            label="科目"
            value={subject}
            chips={SUBJECTS.map((item) => ({ value: item.id, label: item.label }))}
            onChange={props.onSubject}
          />
        </section>
        <section className="sheet-section">
          <h4>年份</h4>
          <ChipGroup
            label="年份"
            value={year ? String(year) : ALL}
            chips={chips((papers ?? []).map((item) => ({ value: String(item.year), label: String(item.year) })))}
            onChange={(value) => props.onYear(value === ALL ? undefined : Number(value))}
          />
        </section>
        <section className="sheet-section">
          <h4>题型</h4>
          <ChipGroup
            label="题型"
            value={kind ?? ALL}
            chips={chips(KINDS[subject].map((item) => ({ value: item.id, label: item.label })))}
            onChange={(value) => props.onKind(value === ALL ? undefined : value)}
          />
        </section>
        <section className="sheet-section">
          <h4>考点</h4>
          <ChipGroup
            label="考点"
            value={topic ?? ALL}
            chips={[{ value: ALL, label: "全部" }]}
            onChange={() => props.onTopic(undefined)}
          />
          {(topics ?? []).map((chapter) => (
            <div key={chapter.chapter} className="sheet-subsection">
              {chapter.chapter !== "" || (topics ?? []).length > 1 ? (
                <h5>{chapter.chapter || UNCHAPTERED_LABEL}</h5>
              ) : null}
              <ChipGroup
                label={chapter.chapter || "考点"}
                value={topic}
                chips={chapter.topics.slice(0, TOPIC_LIMIT).map((item) => ({ value: item.topic, label: item.topic }))}
                onChange={props.onTopic}
              />
            </div>
          ))}
        </section>
      </BottomSheet>
    </>
  );
}
