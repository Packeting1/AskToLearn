import {
  BgColorsOutlined,
  BookOutlined,
  BulbOutlined,
  DeleteOutlined,
  EyeOutlined,
  FontSizeOutlined,
  FormOutlined,
  HighlightOutlined,
  InfoCircleOutlined,
  LineChartOutlined,
  LinkOutlined,
  RadarChartOutlined,
  ReadOutlined,
  RightOutlined,
  SoundOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { Alert, App as AntApp, Button, Input, Slider } from "antd";
import { useEffect, useRef, useState } from "react";

import { ClearStudyData } from "./settings/ClearStudyData";
import pkg from "../../package.json";
import { useWindowWidth } from "../hooks/useWindowWidth";
import { type Capabilities, readCapabilities } from "../lib/api";
import { type BackendConfig, backendFetch, checkHealth, normalizeBaseUrl } from "../lib/backend";
import {
  DETAIL_OPTIONS,
  type FontSize,
  GLANCE_GAP_MAX,
  GLANCE_GAP_MIN,
  GLANCE_QUIET_MAX,
  GLANCE_QUIET_MIN,
  type Preferences,
  type SendShortcut,
  SPEECH_RATE_MAX,
  SPEECH_RATE_MIN,
  type ThemeMode,
  THINKING_OPTIONS,
  detailLabel,
  thinkingLabel,
  updatePreferences,
} from "../lib/prefs";
import { type SurveyStatus, statusLabel } from "../lib/survey";
import { ChoiceList, type Row, SettingsGroup } from "./settings/Rows";
import { Sheet } from "./settings/Sheet";

/** 宽到这里左右分栏；iPad 竖屏、iPhone、台前调度的小窗口都是推入式导航。 */
const WIDE_MIN_WIDTH = 900;

export interface SettingsViewProps {
  config: BackendConfig;
  preferences: Preferences;
  capabilities: Capabilities;
  online: boolean | undefined;
  /** 首次在 iPad 上启动时的提示。 */
  hint?: string;
  /** 本机是否已经有历史会话，决定"清空"能不能点。 */
  hasHistory: boolean;
  /** 个人资料卡上的目标与倒计时。 */
  profile: { initial: string; title: string; subtitle: string };
  /** 问卷入口；后端没有问卷接口时不给。 */
  survey?: { status: SurveyStatus | undefined; onOpen: () => void };
  onSaveConfig: (config: BackendConfig) => void;
  onPreferences: (preferences: Preferences) => void;
  onClose: () => void;
  /** `focus` 让个人资料页直接停在记忆那一段。 */
  onOpenProfile: (focus?: "memory") => void;
  onOpenLearning?: () => void;
  onOpenNotebook?: () => void;
  onClearHistory: () => void;
  onStudyCleared?: () => void;
  /** AI 建议落到设置里的某一页。 */
  focus?: SettingsPage;
  onFocusUsed?: () => void;
}

export type SettingsPage =
  | "connection"
  | "theme"
  | "font"
  | "detail"
  | "thinking"
  | "shortcut"
  | "speech"
  | "glanceQuiet"
  | "glanceGap";

type Page = SettingsPage;

const PAGE_TITLES: Record<Page, string> = {
  connection: "连接",
  theme: "主题",
  font: "正文字号",
  detail: "讲解细度",
  thinking: "思考强度",
  shortcut: "发送快捷键",
  speech: "朗读语速",
  glanceQuiet: "旁观安静时间",
  glanceGap: "旁观最小间隔",
};

const THEMES: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

const FONT_SIZES: { value: FontSize; label: string }[] = [
  { value: "small", label: "小" },
  { value: "medium", label: "中" },
  { value: "large", label: "大" },
];

const SHORTCUTS: { value: SendShortcut; label: string }[] = [
  { value: "enter", label: "Enter 发送" },
  { value: "ctrl", label: "Ctrl+Enter 发送" },
];

const CAPABILITY_ROWS: { key: keyof Capabilities; label: string }[] = [
  { key: "vision", label: "图片提问" },
  { key: "stt", label: "语音输入" },
  { key: "tts", label: "朗读" },
  { key: "learning", label: "学习与记忆" },
  { key: "thinking", label: "思考强度" },
  { key: "boardGlance", label: "画板旁观" },
];

function labelOf<T extends string>(options: { value: T; label: string }[], value: T): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

/** 列表里只放"主机 + 路径"，完整地址在详情页里看。 */
function hostOf(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    return `${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return baseUrl;
  }
}

/** 校验地址；空串留给「保存」按钮的禁用状态，不算格式错误。 */
function addressErrorOf(value: string): string | undefined {
  if (!value.trim()) return undefined;
  try {
    const parsed = new URL(normalizeBaseUrl(value));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "地址要以 http:// 或 https:// 开头";
    }
    if (parsed.search || parsed.hash || parsed.username || parsed.password) {
      return "地址只填写服务器和路径，访问令牌请填在下方";
    }
    return undefined;
  } catch {
    return "地址格式不对，例如 http://192.168.1.10:8000";
  }
}

export function SettingsView({
  config,
  preferences,
  capabilities,
  online,
  hint,
  hasHistory,
  profile,
  survey,
  onSaveConfig,
  onPreferences,
  onClose,
  onOpenProfile,
  onOpenLearning,
  onOpenNotebook,
  onClearHistory,
  onStudyCleared,
  focus,
  onFocusUsed,
}: SettingsViewProps) {
  const [clearing, setClearing] = useState(false);
  const { modal } = AntApp.useApp();
  const wide = useWindowWidth() >= WIDE_MIN_WIDTH;
  const [selected, setSelected] = useState<Page | null>(focus ?? null);
  // 窄窗口的推入 / 返回方向：返回时列表从左边回来，而不是和推入一样的动画。
  const [nav, setNav] = useState<"push" | "pop">("push");
  const openPage = (next: Page) => {
    setNav("push");
    setSelected(next);
  };
  const closePage = () => {
    setNav("pop");
    setSelected(null);
  };
  // 宽窗口没有"列表页"：没选过就停在连接页，右边不留空。
  const page = selected ?? (wide ? "connection" : null);

  // 渲染期对齐一次：同一个请求不能每次重渲染都把学生返回的页面又推回去。
  const [focusRequest, setFocusRequest] = useState<SettingsPage>();
  if (focus && focus !== focusRequest) {
    setFocusRequest(focus);
    setSelected(focus);
  } else if (!focus && focusRequest) {
    setFocusRequest(undefined);
  }

  useEffect(() => {
    if (focus) onFocusUsed?.();
  }, [focus, onFocusUsed]);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [token, setToken] = useState(config.token);
  const [testing, setTesting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [addressTouched, setAddressTouched] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string }>();
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const previousPage = useRef<Page | null>(page);

  const patch = (values: Partial<Preferences>) =>
    onPreferences(updatePreferences({ ...preferences, ...values }));

  const nextConfig: BackendConfig = { baseUrl: normalizeBaseUrl(baseUrl), token: token.trim() };
  const dirty = nextConfig.baseUrl !== config.baseUrl || nextConfig.token !== config.token;
  const unsaved = dirty && !saved;
  // 输入过程中不立刻标红；失焦或点过保存之后才显示原因。
  const addressError = addressTouched ? addressErrorOf(baseUrl) : undefined;

  function editBaseUrl(value: string) {
    setBaseUrl(value);
    setSaved(false);
    setResult(undefined);
  }

  function editToken(value: string) {
    setToken(value);
    setSaved(false);
    setResult(undefined);
  }

  function saveConfig() {
    setAddressTouched(true);
    const invalid = addressErrorOf(baseUrl);
    if (!baseUrl.trim()) {
      setResult({ ok: false, text: "先填写后端地址" });
      return;
    }
    if (invalid) {
      // 地址拼错时每个请求都会抛 TypeError，只显示「读不到数据」；在这里挡下来。
      setResult({ ok: false, text: invalid });
      return;
    }
    try {
      onSaveConfig(nextConfig);
    } catch (reason) {
      setResult({
        ok: false,
        text: reason instanceof Error ? reason.message : "保存失败，检查本机存储权限",
      });
      return;
    }
    setBaseUrl(nextConfig.baseUrl);
    setToken(nextConfig.token);
    setSaved(true);
    setResult(undefined);
  }

  async function testConnection() {
    setAddressTouched(true);
    const invalid = addressErrorOf(baseUrl);
    if (!baseUrl.trim()) {
      setResult({ ok: false, text: "先填写后端地址" });
      return;
    }
    if (invalid) {
      setResult({ ok: false, text: invalid });
      return;
    }
    const target = nextConfig;
    setTesting(true);
    setResult(undefined);
    try {
      if (!(await checkHealth(target))) {
        setResult({ ok: false, text: "连不上这个地址，检查地址、网络和后端是否在运行" });
        return;
      }
      const found = await readCapabilities(
        backendFetch(() => target),
        AbortSignal.timeout(5_000),
      );
      const features = [
        found.vision && "图片提问",
        found.stt && "语音输入",
        found.tts && "朗读",
        found.learning && "学习与记忆",
      ].filter((item) => item !== false && item !== undefined);
      setResult({
        ok: true,
        text:
          features.length > 0
            ? `连接成功，后端支持：${features.join("、")}`
            : "连接成功，但后端没有启用图片、语音输入、朗读和学习记录",
      });
    } catch (reason) {
      setResult({
        ok: false,
        text:
          reason instanceof Error
            ? `连接失败：${reason.message}`
            : "连接失败，检查地址、网络和后端是否在运行",
      });
    } finally {
      setTesting(false);
    }
  }

  // 窄窗口推入 / 返回后，焦点要从已经 inert 的列表移到新页（或移回来），Tab 才不会落在背景里。
  useEffect(() => {
    const before = previousPage.current;
    previousPage.current = page;
    if (wide || before === page) return;
    if (page) detailRef.current?.focus({ preventScroll: true });
    else listRef.current?.focus({ preventScroll: true });
  }, [page, wide]);

  function askClearHistory() {
    modal.confirm({
      title: "清空本机所有会话？",
      content: "只删除这台设备上保存的会话、草稿和画板，后端和别的设备不受影响，删除后无法恢复。",
      okText: "清空",
      okButtonProps: { danger: true },
      cancelText: "取消",
      // 破坏性操作默认停在「取消」上，误按回车也不会删。
      autoFocusButton: "cancel",
      onOk: () => {
        onClearHistory();
        onClose();
      },
    });
  }

  const groups: { title: string; rows: Row[]; footer?: string }[] = [
    {
      title: "连接",
      rows: [
        {
          key: "address",
          icon: <LinkOutlined />,
          label: "后端地址",
          value: hostOf(config.baseUrl),
          onClick: () => openPage("connection"),
        },
        {
          key: "status",
          icon: <LinkOutlined />,
          tone: "green",
          label: "连接状态",
          value: online === undefined ? "检查中" : online ? "已连接" : "连不上",
          onClick: () => openPage("connection"),
        },
      ],
    },
    {
      title: "外观",
      rows: [
        {
          key: "theme",
          icon: <BgColorsOutlined />,
          tone: "gray",
          label: "主题",
          value: labelOf(THEMES, preferences.theme),
          onClick: () => openPage("theme"),
        },
        {
          key: "font",
          icon: <FontSizeOutlined />,
          tone: "gray",
          label: "正文字号",
          value: labelOf(FONT_SIZES, preferences.fontSize),
          onClick: () => openPage("font"),
        },
        {
          key: "thinking-display",
          icon: <EyeOutlined />,
          tone: "green",
          label: "显示思考过程",
          checked: preferences.showThinking,
          onCheckedChange: (checked) => patch({ showThinking: checked }),
        },
      ],
      footer: "iOS / iPadOS 上字号还会跟着系统的「文字大小」一起缩放。",
    },
    {
      title: "回答",
      rows: [
        {
          key: "detail",
          icon: <ReadOutlined />,
          tone: "orange",
          label: "讲解细度",
          value: detailLabel(preferences.detail),
          onClick: () => openPage("detail"),
        },
        ...(capabilities.thinking
          ? [
              {
                key: "thinking",
                icon: <ThunderboltOutlined />,
                tone: "orange",
                label: "思考强度",
                value: thinkingLabel(preferences.thinking),
                onClick: () => openPage("thinking"),
              } satisfies Row,
            ]
          : []),
        {
          key: "shortcut",
          icon: <RadarChartOutlined />,
          tone: "gray",
          label: "发送快捷键",
          value: labelOf(SHORTCUTS, preferences.sendShortcut),
          onClick: () => openPage("shortcut"),
        },
        ...(capabilities.suggest
          ? [
              {
                key: "suggest",
                icon: <BulbOutlined />,
                tone: "blue",
                label: "推荐追问",
                checked: preferences.suggest,
                onCheckedChange: (checked) => patch({ suggest: checked }),
              } satisfies Row,
            ]
          : []),
        {
          key: "auto-read",
          icon: <SoundOutlined />,
          tone: "red",
          label: "自动朗读回答",
          checked: preferences.autoRead,
          onCheckedChange: (checked) => patch({ autoRead: checked }),
        },
        {
          key: "rate",
          icon: <SoundOutlined />,
          tone: "red",
          label: "朗读语速",
          value: `${preferences.speechRate.toFixed(2)}x`,
          onClick: () => openPage("speech"),
        },
      ],
      footer: "自动朗读需要后端开启朗读；iPad 上第一次可能要手动允许一次。",
    },
  ];

  groups.push({
    title: "画板",
    rows: [
      {
        key: "attach",
        icon: <HighlightOutlined />,
        tone: "orange",
        label: "随消息自动附带画板",
        checked: preferences.attachBoard,
        onCheckedChange: (checked) => patch({ attachBoard: checked }),
      },
      ...(capabilities.boardGlance
        ? [
            {
              key: "watch",
              icon: <HighlightOutlined />,
              tone: "orange",
              label: "画板旁观",
              checked: preferences.watchBoard,
              onCheckedChange: (checked) => patch({ watchBoard: checked }),
            } satisfies Row,
            {
              key: "glanceQuiet",
              icon: <EyeOutlined />,
              tone: "orange",
              label: "旁观安静时间",
              value: `${preferences.glanceQuietSeconds} 秒`,
              onClick: () => openPage("glanceQuiet"),
            } satisfies Row,
            {
              key: "glanceGap",
              icon: <EyeOutlined />,
              tone: "orange",
              label: "旁观最小间隔",
              value: `${preferences.glanceMinGapSeconds} 秒`,
              onClick: () => openPage("glanceGap"),
            } satisfies Row,
          ]
        : []),
    ],
    footer: "画板旁观只看不打断你；发现明显错误才提示一句。",
  });

  if (capabilities.learning) {
    const rows: Row[] = [];
    if (survey) {
      rows.push({
        key: "survey",
        icon: <FormOutlined />,
        tone: "blue",
        label: "个人调查问卷",
        value: statusLabel(survey.status),
        onClick: survey.onOpen,
      });
    }
    rows.push({
      key: "memory",
      icon: <UserOutlined />,
      tone: "gray",
      label: "AI 的记忆",
      value: "查看、修改",
      onClick: () => onOpenProfile("memory"),
    });
    if (onOpenLearning) {
      rows.push({
        key: "learning",
        icon: <LineChartOutlined />,
        tone: "green",
        label: "我的学习",
        onClick: onOpenLearning,
      });
    }
    if (onOpenNotebook) {
      rows.push({
        key: "notebook",
        icon: <BookOutlined />,
        tone: "orange",
        label: "笔记本",
        onClick: onOpenNotebook,
      });
    }
    rows.push({ key: "clear-study", icon: <DeleteOutlined />, tone: "red", danger: true,
      label: "清除学习数据", onClick: () => setClearing(true) });
    groups.push({ title: "学习与记忆", rows });
  }

  groups.push({
    title: "本机数据",
    rows: [
      {
        key: "clear",
        icon: <DeleteOutlined />,
        tone: "red",
        label: "清空全部会话",
        danger: true,
        onClick: hasHistory ? askClearHistory : undefined,
      },
    ],
    footer: "会话、草稿和画板只保存在这台设备上，删掉就找不回来。",
  });

  groups.push({
    title: "关于",
    rows: [
      {
        key: "version",
        icon: <InfoCircleOutlined />,
        tone: "gray",
        label: "版本",
        value: pkg.version,
      },
    ],
    footer: `AskToLearn ${pkg.version}：界面是 antd 6 与 @ant-design/x 2，AI 层是 pydantic-ai。iPad 上不能跑后端，只填服务器上的地址和访问令牌。感谢 markstream-react、KaTeX 与 pydantic-ai 的作者。`,
  });

  const pageBody = () => {
    if (page === null) return null;
    switch (page) {
      case "connection":
        return (
          <>
            <div className="settings-group">
              <label className="settings-field">
                <span className="settings-field-label">后端地址</span>
                <Input
                  value={baseUrl}
                  onChange={(event) => editBaseUrl(event.target.value)}
                  onPressEnter={saveConfig}
                  onBlur={() => setAddressTouched(true)}
                  placeholder="http://127.0.0.1:8000"
                  spellCheck={false}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  inputMode="url"
                  status={addressError ? "error" : undefined}
                  aria-invalid={addressError !== undefined}
                  aria-describedby={addressError ? "settings-address-error" : undefined}
                />
              </label>
              <label className="settings-field">
                <span className="settings-field-label">访问令牌</span>
                <Input.Password
                  value={token}
                  onChange={(event) => editToken(event.target.value)}
                  onPressEnter={saveConfig}
                  placeholder="后端没设置令牌就不填"
                  autoComplete="new-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                />
              </label>
            </div>
            {addressError && (
              <p id="settings-address-error" className="settings-error" role="alert">
                {addressError}
              </p>
            )}
            {hint && <p className="settings-footnote">{hint}</p>}
            <div className="settings-actions">
              <Button
                type="primary"
                onClick={saveConfig}
                // 首次启动（有提示）即使地址没改也要能按保存，App 靠这次保存退出引导。
                disabled={testing || !baseUrl.trim() || (!unsaved && !hint)}
              >
                保存
              </Button>
              <Button loading={testing} onClick={() => void testConnection()}>
                测试连接
              </Button>
              {saved && (
                <span className="settings-saved" role="status">
                  已保存
                </span>
              )}
              {unsaved && <span className="settings-footnote">改完记得保存。</span>}
            </div>
            {result && (
              <Alert
                className="settings-result"
                type={result.ok ? "success" : "error"}
                showIcon
                title={result.text}
              />
            )}
            <SettingsGroup
              title="后端能力"
              rows={[
                {
                  key: "now",
                  label: "连接状态",
                  value: online === undefined ? "检查中" : online ? "已连接" : "连不上",
                },
                ...CAPABILITY_ROWS.map(({ key, label }) => ({
                  key,
                  label,
                  value: capabilities[key] ? "开" : "关",
                })),
              ]}
              footer="这些开关在后端配置页 /admin 里改；这里只显示，改完切回应用就会刷新。"
            />
            <p className="settings-footnote">
              桌面端默认是本机的 127.0.0.1:8000；iPad 上填同一局域网里电脑的地址，或云端地址。
              换了地址会立刻重新连接。
            </p>
          </>
        );
      case "theme":
        return (
          <>
            <ChoiceList
              label="主题"
              value={preferences.theme}
              options={THEMES}
              onChange={(value) => patch({ theme: value })}
            />
            <p className="settings-footnote">选「跟随系统」时和 iPad 的深色模式一起切换。</p>
          </>
        );
      case "font":
        return (
          <>
            <ChoiceList
              label="正文字号"
              value={preferences.fontSize}
              options={FONT_SIZES}
              onChange={(value) => patch({ fontSize: value })}
            />
            <p className="settings-footnote">只影响消息正文。</p>
          </>
        );
      case "detail":
        return (
          <>
            <ChoiceList
              label="讲解细度"
              value={preferences.detail}
              options={DETAIL_OPTIONS}
              onChange={(value) => patch({ detail: value })}
            />
            <p className="settings-footnote">
              速览只给结论和一句依据；详解会把每一步的依据写出来，先例子后抽象。
            </p>
          </>
        );
      case "thinking":
        return (
          <>
            <ChoiceList
              label="思考强度"
              value={preferences.thinking}
              options={THINKING_OPTIONS}
              onChange={(value) => patch({ thinking: value })}
            />
            <p className="settings-footnote">
              选「默认」时用后端配置的值。只有 DeepSeek 方言支持逐条调整，其他后端不显示这一页。
            </p>
          </>
        );
      case "shortcut":
        return (
          <>
            <ChoiceList
              label="发送快捷键"
              value={preferences.sendShortcut}
              options={SHORTCUTS}
              onChange={(value) => patch({ sendShortcut: value })}
            />
            <p className="settings-footnote">选 Ctrl+Enter 时，直接按 Enter 是换行。</p>
          </>
        );
      case "speech":
        return (
          <>
            <div className="settings-group">
              <div className="settings-row">
                <span className="settings-label">语速</span>
                <span className="settings-value">{preferences.speechRate.toFixed(2)}x</span>
              </div>
              <div className="settings-slider">
                <Slider
                  min={SPEECH_RATE_MIN}
                  max={SPEECH_RATE_MAX}
                  step={0.05}
                  value={preferences.speechRate}
                  onChange={(value) => patch({ speechRate: value })}
                  marks={{ 0.5: "0.5x", 1: "1x", 1.5: "1.5x", 2: "2x" }}
                  tooltip={{ formatter: (value) => `${value}x` }}
                />
              </div>
            </div>
            <p className="settings-footnote">本地变速不变调，不改后端配置。</p>
          </>
        );
      case "glanceQuiet":
        return (
          <>
            <div className="settings-group">
              <div className="settings-row">
                <span className="settings-label">最后一笔之后安静</span>
                <span className="settings-value">{preferences.glanceQuietSeconds} 秒</span>
              </div>
              <div className="settings-slider">
                <Slider
                  min={GLANCE_QUIET_MIN}
                  max={GLANCE_QUIET_MAX}
                  step={5}
                  value={preferences.glanceQuietSeconds}
                  onChange={(value) => patch({ glanceQuietSeconds: value })}
                  marks={{ 5: "5 秒", 60: "60", 120: "120 秒" }}
                  tooltip={{ formatter: (value) => `${value} 秒` }}
                />
              </div>
            </div>
            <p className="settings-footnote">
              最后一笔落下后安静这么久，AI 才会自动看一眼画板。太短会在换行、拿橡皮时频繁发请求。
            </p>
          </>
        );
      case "glanceGap":
        return (
          <>
            <div className="settings-group">
              <div className="settings-row">
                <span className="settings-label">两次自动观看至少间隔</span>
                <span className="settings-value">{preferences.glanceMinGapSeconds} 秒</span>
              </div>
              <div className="settings-slider">
                <Slider
                  min={GLANCE_GAP_MIN}
                  max={GLANCE_GAP_MAX}
                  step={10}
                  value={preferences.glanceMinGapSeconds}
                  onChange={(value) => patch({ glanceMinGapSeconds: value })}
                  marks={{ 30: "30", 180: "3 分", 600: "10 分" }}
                  tooltip={{ formatter: (value) => `${value} 秒` }}
                />
              </div>
            </div>
            <p className="settings-footnote">省 token 用；「现在看看」按钮不受这个间隔限制。</p>
          </>
        );
    }
  };

  return (
    <Sheet
      title={wide ? "设置" : page ? PAGE_TITLES[page] : "设置"}
      onClose={onClose}
      onBack={wide ? undefined : page ? () => closePage() : undefined}
      // 窄窗口的列表页自己有大标题，导航栏那行小字就重复了。
      hideTitle={!wide && !page}
    >
      <div className="settings-columns" data-view={page ? "detail" : "list"} data-nav={nav}>
        <div
          ref={listRef}
          className="settings-list"
          tabIndex={-1}
          inert={!wide && page ? true : undefined}
        >
          {/* 窄窗口的列表页用 iOS 的大标题：导航栏里那一行小字只是滚动之后的收口，
              列表顶部还要有一个「设置」压住整页。 */}
          {!wide && <h1 className="settings-large-title">设置</h1>}
          <button type="button" className="profile-card" onClick={() => onOpenProfile()}>
            <span className="profile-avatar">{profile.initial}</span>
            <span className="profile-card-text">
              <span className="profile-card-title">{profile.title}</span>
              <span className="profile-card-sub">{profile.subtitle}</span>
            </span>
            <RightOutlined className="settings-chevron" />
          </button>
          {groups.map((group) => (
            <SettingsGroup
              key={group.title}
              title={group.title}
              rows={group.rows}
              footer={group.footer}
            />
          ))}
        </div>
        {page && (
          <div key={page} ref={detailRef} className="settings-detail" tabIndex={-1}>
            <h3 className="settings-detail-title">{PAGE_TITLES[page]}</h3>
            {pageBody()}
          </div>
        )}
      </div>
      {clearing && <ClearStudyData onClose={() => setClearing(false)} onCleared={onStudyCleared} />}
    </Sheet>
  );
}
