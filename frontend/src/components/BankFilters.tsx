import { DownOutlined } from "@ant-design/icons";
import { Segmented, Select } from "antd";
import type { ReactNode } from "react";

import { type BankPaper, KINDS, type MarkKind, SUBJECTS, type Subject } from "../lib/bank";
import { type ChapterTopics, TOPIC_LIMIT, UNCHAPTERED_LABEL, topicGroups } from "../lib/bankStats";
import { BottomSheet } from "./BottomSheet";
import { ChipGroup } from "./ChipGroup";

export interface BankFilterState {
  subject: Subject;
  year?: number;
  kind?: string;
  topic?: string;
  /** 只看收藏过 / 标了不确定的题。 */
  mark?: MarkKind;
}

const MARKS: { value: MarkKind; label: string }[] = [
  { value: "star", label: "收藏" },
  { value: "unsure", label: "不确定" },
];

interface Props extends BankFilterState {
  papers?: BankPaper[];
  topics?: ChapterTopics[];
  onSubject: (value: Subject) => void;
  onYear: (value: number | undefined) => void;
  onKind: (value: string | undefined) => void;
  onTopic: (value: string | undefined) => void;
  onMark: (value: MarkKind | undefined) => void;
  /** 「我的薄弱点」模式下年份、题型、考点和标记都不参与挑题。 */
  disabled: boolean;
  /** 窄窗口（手机）：筛选收成一行摘要，点开在底部面板里选。 */
  compact: boolean;
  /** 搜索框：宽屏夹在科目和筛选之间，窄屏跟在摘要后面。 */
  search: ReactNode;
  sheetOpen: boolean;
  onSheetOpen: (open: boolean) => void;
}

const ALL = "";

function summary({ subject, year, kind, topic, mark }: BankFilterState): string[] {
  const subjectLabel = SUBJECTS.find((item) => item.id === subject)?.label ?? subject;
  const kindLabel = KINDS[subject].find((item) => item.id === kind)?.label;
  const markLabel = MARKS.find((item) => item.value === mark)?.label;
  return [
    subjectLabel,
    year ? `${year} 年` : "全部年份",
    kindLabel ?? "全部题型",
    topic ?? "全部考点",
    ...(mark ? [`标记：${markLabel}`] : []),
  ];
}

/** 练习页的筛选：宽屏是科目分段加三个下拉；手机上是一行摘要，点开在底部面板里用胶囊选。 */
export function BankFilters(props: Props) {
  const { subject, year, kind, topic, mark, papers, topics, compact, search, disabled } = props;
  const paperList = papers ?? [];
  const chapters = topics ?? [];
  const chips = (list: { value: string; label: string }[]) => [{ value: ALL, label: "全部" }, ...list];
  // 「我的薄弱点」模式下这几项不起作用，置灰比静默忽略更诚实。
  const withDisabled = <T extends string | number>(list: { value: T; label: string }[]) =>
    list.map((chip) => ({ ...chip, disabled }));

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
            disabled={disabled}
            value={year}
            onChange={(value) => props.onYear(value)}
            options={paperList.map((item) => ({ label: String(item.year), value: item.year }))}
          />
          <Select<string>
            allowClear
            placeholder="题型"
            aria-label="题型"
            disabled={disabled}
            value={kind}
            onChange={(value) => props.onKind(value)}
            options={KINDS[subject]}
          />
          <Select<string>
            allowClear
            showSearch
            placeholder="考点"
            aria-label="考点"
            disabled={disabled}
            value={topic}
            onChange={(value) => props.onTopic(value)}
            options={topicGroups(chapters)}
          />
        </div>
        <div className="bank-filter-row">
          <Select<MarkKind>
            allowClear
            placeholder="标记"
            aria-label="标记"
            disabled={disabled}
            value={mark}
            onChange={(value) => props.onMark(value)}
            options={MARKS}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        className="bank-filter-summary"
        aria-haspopup="dialog"
        aria-expanded={props.sheetOpen}
        onClick={() => props.onSheetOpen(true)}
      >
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
          <h4>标记</h4>
          <ChipGroup
            label="标记"
            value={mark ?? ALL}
            chips={[
              { value: ALL, label: "全部", disabled },
              ...MARKS.map((item) => ({ ...item, disabled })),
            ]}
            onChange={(value) => props.onMark(value === ALL ? undefined : (value as MarkKind))}
          />
        </section>
        <section className="sheet-section">
          <h4>年份</h4>
          <ChipGroup
            label="年份"
            value={year ? String(year) : ALL}
            chips={withDisabled(
              chips(paperList.map((item) => ({ value: String(item.year), label: String(item.year) }))),
            )}
            onChange={(value) => props.onYear(value === ALL ? undefined : Number(value))}
          />
        </section>
        <section className="sheet-section">
          <h4>题型</h4>
          <ChipGroup
            label="题型"
            value={kind ?? ALL}
            chips={withDisabled(chips(KINDS[subject].map((item) => ({ value: item.id, label: item.label }))))}
            onChange={(value) => props.onKind(value === ALL ? undefined : value)}
          />
        </section>
        <section className="sheet-section">
          <h4>考点</h4>
          <ChipGroup
            label="考点"
            value={topic ?? ALL}
            chips={[{ value: ALL, label: "全部", disabled }]}
            onChange={() => props.onTopic(undefined)}
          />
          {chapters.map((chapter) => (
            <div key={chapter.chapter} className="sheet-subsection">
              {chapter.chapter !== "" || chapters.length > 1 ? (
                <h5>{chapter.chapter || UNCHAPTERED_LABEL}</h5>
              ) : null}
              <ChipGroup
                label={chapter.chapter || "考点"}
                value={topic}
                chips={withDisabled(
                  chapter.topics.slice(0, TOPIC_LIMIT).map((item) => ({ value: item.topic, label: item.topic })),
                )}
                onChange={props.onTopic}
              />
            </div>
          ))}
        </section>
      </BottomSheet>
    </>
  );
}
