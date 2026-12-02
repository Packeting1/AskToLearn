import { useState } from "react";

import {
  type RangeSelection,
  ALL_YEARS,
  RECENT_PRESETS,
  draftOf,
  selectionLabel,
  setEdge,
} from "../lib/statsRange";
import { BottomSheet } from "./BottomSheet";
import { ChipGroup } from "./ChipGroup";

interface Props {
  selection: RangeSelection;
  /** 这一科有卷的年份；还没取到时是空，自定义不可选。 */
  years: number[];
  onChange: (selection: RangeSelection) => void;
}

const CUSTOM = "range";

function chipValue(selection: RangeSelection): string {
  if (selection.mode === "all") return "all";
  return selection.mode === "recent" ? `recent-${selection.count}` : CUSTOM;
}

/** 规律页的年份范围：一排胶囊（全部 / 近几年 / 自定义），自定义在底部面板里分别点起止年份。 */
export function StatsRangePicker({ selection, years, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const sorted = [...years].sort((a, b) => a - b);
  const draft = draftOf(selection, sorted);

  function pick(value: string) {
    if (value === "all") onChange(ALL_YEARS);
    else if (value === CUSTOM) {
      if (selection.mode !== "range") onChange({ mode: "range", ...draft });
      setOpen(true);
    } else onChange({ mode: "recent", count: Number(value.slice("recent-".length)) });
  }

  function edge(which: "from" | "to", year: number) {
    onChange({ mode: "range", ...setEdge(draft, which, year) });
  }

  const yearChips = sorted.map((year) => ({ value: year, label: String(year) }));
  return (
    <div className="stats-range">
      <ChipGroup
        label="年份范围"
        value={chipValue(selection)}
        chips={[
          { value: "all", label: "全部年份" },
          ...RECENT_PRESETS.map((count) => ({ value: `recent-${count}`, label: `近 ${count} 年` })),
          {
            value: CUSTOM,
            label: selection.mode === "range" ? selectionLabel(selection) : "自定义…",
            disabled: sorted.length === 0,
          },
        ]}
        onChange={pick}
      />
      <BottomSheet open={open} onClose={() => setOpen(false)} title="选年份范围">
        <section className="sheet-section">
          <h4>从</h4>
          <ChipGroup label="起始年份" value={draft.from} chips={yearChips} onChange={(year) => edge("from", year)} />
        </section>
        <section className="sheet-section">
          <h4>到</h4>
          <ChipGroup label="截止年份" value={draft.to} chips={yearChips} onChange={(year) => edge("to", year)} />
        </section>
        <p className="bank-note">想看单独一年，起止选同一年。</p>
      </BottomSheet>
    </div>
  );
}
