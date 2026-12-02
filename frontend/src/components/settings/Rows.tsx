import { CheckOutlined, RightOutlined } from "@ant-design/icons";
import { Switch } from "antd";
import type { ReactNode } from "react";

/** 左侧彩色小方块的底色，都取 antd 的主题变量。 */
export type IconTone = "blue" | "gray" | "green" | "orange" | "red";

interface RowBase {
  key: string;
  label: string;
  icon?: ReactNode;
  tone?: IconTone;
}

export interface InfoRow extends RowBase {
  value?: string;
  /** 有值时整行可点，右侧出现箭头（危险动作不出现箭头）。 */
  onClick?: () => void;
  danger?: boolean;
}

export interface ToggleRow extends RowBase {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

export type Row = InfoRow | ToggleRow;

function RowIcon({ row }: { row: Row }) {
  if (!row.icon) return null;
  return <span className={`settings-icon tone-${row.tone ?? "blue"}`}>{row.icon}</span>;
}

function SettingsRow({ row }: { row: Row }) {
  const classes = `settings-row${row.icon ? " has-icon" : ""}`;
  if ("checked" in row) {
    return (
      <div className={classes}>
        <RowIcon row={row} />
        <span className="settings-label">{row.label}</span>
        {/* 不用 small：22pt 的开关在 iPad 上手指点得到，比例也更接近 iOS 的 51×31。 */}
        <Switch
          checked={row.checked}
          onChange={row.onCheckedChange}
          aria-label={row.label}
        />
      </div>
    );
  }
  const content = (
    <>
      <RowIcon row={row} />
      <span className="settings-label">{row.label}</span>
      {row.value && <span className="settings-value">{row.value}</span>}
      {row.onClick && !row.danger && <RightOutlined className="settings-chevron" />}
    </>
  );
  if (!row.onClick) return <div className={classes}>{content}</div>;
  return (
    <button
      type="button"
      className={row.danger ? `${classes} settings-danger` : classes}
      onClick={row.onClick}
    >
      {content}
    </button>
  );
}

/** 一张圆角分组卡上方的标题和下方的灰色小字（iOS 分组页脚）。 */
export function SettingsSection({
  title,
  children,
  footer,
  head,
}: {
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** 标题右侧的按钮（如"清空全部"）。 */
  head?: ReactNode;
}) {
  return (
    <section className="settings-section">
      {(title || head) && (
        <div className="settings-section-head">
          {title && <h3 className="settings-group-title">{title}</h3>}
          {head}
        </div>
      )}
      {children}
      {footer && <p className="settings-footnote">{footer}</p>}
    </section>
  );
}

/** iOS「设置」里的一张圆角分组卡。 */
export function SettingsGroup({
  title,
  rows,
  footer,
}: {
  title?: string;
  rows: Row[];
  footer?: ReactNode;
}) {
  return (
    <SettingsSection title={title} footer={footer}>
      <div className="settings-group" role="group" aria-label={title}>
        {rows.map((row) => (
          <SettingsRow key={row.key} row={row} />
        ))}
      </div>
    </SettingsSection>
  );
}

/** 单选页：一行一个选项，右边打勾。 */
export function ChoiceList<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="settings-group" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className="settings-row"
          onClick={() => onChange(option.value)}
        >
          <span className="settings-label">{option.label}</span>
          {value === option.value && <CheckOutlined className="settings-check" />}
        </button>
      ))}
    </div>
  );
}
