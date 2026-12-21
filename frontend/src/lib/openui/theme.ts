import { createTheme } from "@openuidev/react-ui";

const FONT = `-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif`;

/** iOS 系统色：图表按这个顺序取色，深浅色下都够清楚。 */
const CHART_COLORS = ["#007aff", "#ff9500", "#34c759", "#af52de", "#ff3b30", "#5ac8fa", "#ffcc00", "#ff2d55"];

/**
 * 把 OpenUI 的设计 token 对到本项目的 token（见 App.css）。值是 CSS 变量，随深浅色自动换；
 * 没写的 token 用 OpenUI 自带的（深色时 ThemeProvider 换成它的深色默认值）。
 */
export const studyTheme = createTheme({
  background: "var(--bg)",
  foreground: "var(--panel)",
  popoverBackground: "var(--panel)",
  textNeutralPrimary: "var(--label)",
  textNeutralSecondary: "var(--muted)",
  textNeutralTertiary: "var(--label-tertiary)",
  textNeutralLink: "var(--accent)",
  textBrand: "var(--accent)",
  textAccentPrimary: "var(--label-on-accent)",
  interactiveAccentDefault: "var(--accent)",
  interactiveAccentHover: "color-mix(in srgb, var(--accent) 85%, transparent)",
  interactiveAccentPressed: "color-mix(in srgb, var(--accent) 70%, black)",
  interactiveAccentDisabled: "color-mix(in srgb, var(--accent) 40%, transparent)",
  borderDefault: "var(--separator-hairline)",
  fontBody: FONT,
  fontHeading: FONT,
  fontLabel: FONT,
  fontNumbers: FONT,
  defaultChartPalette: CHART_COLORS,
});
