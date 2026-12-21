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
  LockOutlined,
  LogoutOutlined,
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
import { type Capabilities } from "../lib/api";
import { changePassword } from "../lib/auth";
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
  preferences: Preferences;
  capabilities: Capabilities;
  /** 本机是否已经有历史会话，决定"清空"能不能点。 */
  hasHistory: boolean;
  /** 个人资料卡：登录账号的昵称、邮箱和头像。 */
  profile: { initial: string; title: string; subtitle: string; avatarSrc?: string };
  /** 问卷入口；后端没有问卷接口时不给。 */
  survey?: { status: SurveyStatus | undefined; onOpen: () => void };
  onPreferences: (preferences: Preferences) => void;
  onClose: () => void;
  /** `focus` 让个人资料页直接停在记忆那一段。 */
  onOpenProfile: (focus?: "memory") => void;
  onOpenLearning?: () => void;
  onOpenNotebook?: () => void;
  onLogout?: () => void;
  onClearHistory: () => void;
  onStudyCleared?: () => void;
  /** AI 建议落到设置里的某一页。 */
  focus?: SettingsPage;
  onFocusUsed?: () => void;
}

export type SettingsPage =
  | "theme"
  | "font"
  | "detail"
  | "thinking"
  | "shortcut"
  | "speech"
  | "glanceQuiet"
  | "glanceGap"
  | "password";

type Page = SettingsPage;

const PAGE_TITLES: Record<Page, string> = {
  theme: "主题",
  font: "正文字号",
  detail: "讲解细度",
  thinking: "思考强度",
  shortcut: "发送快捷键",
  speech: "朗读语速",
  glanceQuiet: "旁观安静时间",
  glanceGap: "旁观最小间隔",
  password: "修改密码",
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

function labelOf<T extends string>(options: { value: T; label: string }[], value: T): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

export function SettingsView({
  preferences,
  capabilities,
  hasHistory,
  profile,
  survey,
  onPreferences,
  onClose,
  onOpenProfile,
  onOpenLearning,
  onOpenNotebook,
  onLogout,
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
  // 宽窗口右侧默认停在主题页；不再提供自定义后端连接入口。
  const page = selected ?? (wide ? "theme" : null);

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
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string>();
  const [passwordSaved, setPasswordSaved] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const previousPage = useRef<Page | null>(page);

  const patch = (values: Partial<Preferences>) =>
    onPreferences(updatePreferences({ ...preferences, ...values }));

  async function submitPassword() {
    if (passwordBusy) return;
    setPasswordError(undefined);
    setPasswordSaved(false);
    if (!currentPassword) {
      setPasswordError("请填写当前密码");
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError("新密码至少 8 位");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("两次输入的新密码不一样");
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError("新密码不能和当前密码相同");
      return;
    }
    setPasswordBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSaved(true);
    } catch (reason) {
      setPasswordError(reason instanceof Error ? reason.message : "修改密码失败");
    } finally {
      setPasswordBusy(false);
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

  const accountRows: Row[] = [
    {
      key: "password",
      icon: <LockOutlined />,
      tone: "blue",
      label: "修改密码",
      value: "更新登录密码",
      onClick: () => openPage("password"),
    },
  ];
  if (onLogout) {
    accountRows.push({
      key: "logout",
      icon: <LogoutOutlined />,
      tone: "red",
      label: "退出登录",
      danger: true,
      onClick: onLogout,
    });
  }
  groups.push({
    title: "账号",
    rows: accountRows,
    footer: "修改密码需要输入当前密码；退出后回到登录页，学习记录仍按账号保存在后端。",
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
    footer: `AskToLearn ${pkg.version}：界面是 antd 6 与 @ant-design/x 2，AI 层是 pydantic-ai。后端地址已固定，登录账号后即可使用；iPad 上不能跑后端。感谢 markstream-react、KaTeX 与 pydantic-ai 的作者。`,
  });

  const pageBody = () => {
    if (page === null) return null;
    switch (page) {
      case "password":
        return (
          <>
            {passwordSaved && (
              <Alert
                className="settings-result"
                type="success"
                showIcon
                title="密码已修改，下次登录请使用新密码"
              />
            )}
            {passwordError && (
              <Alert
                className="settings-result"
                type="error"
                showIcon
                title={passwordError}
              />
            )}
            <div className="settings-group">
              <label className="settings-field">
                <span className="settings-field-label">当前密码</span>
                <Input.Password
                  value={currentPassword}
                  onChange={(event) => {
                    setCurrentPassword(event.target.value);
                    setPasswordSaved(false);
                    setPasswordError(undefined);
                  }}
                  placeholder="输入当前登录密码"
                  autoComplete="current-password"
                />
              </label>
              <label className="settings-field">
                <span className="settings-field-label">新密码</span>
                <Input.Password
                  value={newPassword}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    setPasswordSaved(false);
                    setPasswordError(undefined);
                  }}
                  placeholder="至少 8 位"
                  autoComplete="new-password"
                />
              </label>
              <label className="settings-field">
                <span className="settings-field-label">确认新密码</span>
                <Input.Password
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setPasswordSaved(false);
                    setPasswordError(undefined);
                  }}
                  onPressEnter={() => void submitPassword()}
                  placeholder="再输入一遍新密码"
                  autoComplete="new-password"
                />
              </label>
            </div>
            <div className="settings-actions">
              <Button
                type="primary"
                loading={passwordBusy}
                disabled={!currentPassword || !newPassword || !confirmPassword}
                onClick={() => void submitPassword()}
              >
                保存新密码
              </Button>
            </div>
            <p className="settings-footnote">
              密码只保存加盐摘要；修改成功后当前设备保持登录，下次登录用新密码。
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
            {profile.avatarSrc ? (
              <span className="profile-avatar profile-avatar-image">
                <img src={profile.avatarSrc} alt="" draggable={false} />
              </span>
            ) : (
              <span className="profile-avatar">{profile.initial}</span>
            )}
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
