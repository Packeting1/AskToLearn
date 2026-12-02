import "../styles/bottom-sheet.css";

export interface Chip<T extends string | number> {
  value: T;
  label: string;
  disabled?: boolean;
}

interface ChipGroupProps<T extends string | number> {
  chips: Chip<T>[];
  value: T | undefined;
  onChange: (value: T) => void;
  label: string;
}

/** 一排可点的胶囊，选中的那颗填色。用于底部面板里的年份、题型、考点：比下拉在触屏上好点。 */
export function ChipGroup<T extends string | number>({ chips, value, onChange, label }: ChipGroupProps<T>) {
  return (
    <div className="chip-group" role="group" aria-label={label}>
      {chips.map((chip) => (
        <button
          key={chip.value}
          type="button"
          className={`chip${chip.value === value ? " is-on" : ""}`}
          aria-pressed={chip.value === value}
          disabled={chip.disabled}
          onClick={() => onChange(chip.value)}
        >
          {chip.label}
        </button>
      ))}
    </div>
  );
}
