import type { Theme } from "@openuidev/intelligent-ui-library";

const FONT = `-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif`;

/**
 * 把组件库的设计 token 对到本项目的 token（见 App.css）。值是 CSS 变量，随深浅色自动换，
 * 所以深浅两套主题共用这一份；没写的 token 用组件库自带的。
 * 文字、卡片底和描边跟着 react-components 的键走，图表色、强调色用组件库自己的 intelligent* 键。
 */
export const studyTheme: Theme = {
  foreground: "var(--panel)",
  textNeutralPrimary: "var(--label)",
  textNeutralSecondary: "var(--muted)",
  intelligentFont: FONT,
  intelligentInfo: "var(--accent)",
  intelligentInfoSoft: "color-mix(in srgb, var(--accent) 12%, transparent)",
  intelligentFocus: "var(--accent)",
  intelligentRangeThumb: "var(--accent)",
  intelligentBorder: "var(--separator-hairline)",
  // iOS 系统色：图表按这个顺序取色，深浅色下都够清楚。
  intelligentChart1: "#007aff",
  intelligentChart2: "#ff9500",
  intelligentChart3: "#34c759",
  intelligentChart4: "#af52de",
  intelligentChart5: "#ff3b30",
  intelligentChart6: "#5ac8fa",
};
