import { DatePicker } from "antd";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  month?: boolean;
  min?: string;
  id?: string;
  disabled?: boolean;
  optional?: boolean;
  className?: string;
}

export function StudyDate({ label, value, onChange, month, min, optional, ...props }: Props) {
  return <DatePicker
    {...props}
    aria-label={label}
    picker={month ? "month" : "date"}
    format={month ? "YYYY年M月" : "YYYY年M月D日"}
    value={value ? dayjs(value).locale("zh-cn") : null}
    minDate={min ? dayjs(min) : undefined}
    allowClear={!!optional}
    inputReadOnly
    onChange={(next) => onChange(next?.format(month ? "YYYY-MM" : "YYYY-MM-DD") ?? "")}
  />;
}
