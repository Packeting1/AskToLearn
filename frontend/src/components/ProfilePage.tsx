import {
  BookOutlined,
  BulbOutlined,
  FileDoneOutlined,
  FormOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import { Alert, App as AntApp } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";

import type { LearningSummary } from "../hooks/useLearningSummary";
import type { Capabilities } from "../lib/api";
import {
  type LearningTab,
  type LearningView,
  type Note,
  fetchLearning,
  fetchNotes,
  profileCard,
} from "../lib/learning";
import type { AuthUser } from "../lib/session";
import { type SurveyStatus, statusLabel } from "../lib/survey";
import { LoadingBlock } from "./Loading";
import { Facts } from "./profile/Facts";
import { LearningAnalysis } from "./profile/LearningAnalysis";
import { MemoryManager } from "./profile/MemoryManager";
import { type Row, SettingsGroup } from "./settings/Rows";
import { Sheet } from "./settings/Sheet";

interface ProfilePageProps {
  /** 登录账号的昵称、邮箱和头像。 */
  user?: AuthUser;
  avatarSrc?: string;
  capabilities: Capabilities;
  /** 侧栏摘要，画像还没读回来时先拿它顶。 */
  summary: LearningSummary;
  /** 从设置或 AI 建议进来：打开就滚到画像 / 分析 / 记忆那一段。 */
  focus?: "memory" | "analysis";
  /** 问卷的状态和入口；后端没有问卷接口时不给。 */
  survey?: { status: SurveyStatus | undefined; updatedAt: string | null; onOpen: () => void };
  onClose: () => void;
  /** 从设置里进来的：左上角是返回设置。 */
  onBack?: () => void;
  onOpenLearning: (tab: LearningTab) => void;
  onOpenNotebook?: () => void;
  onOpenAnswers?: () => void;
  onOpenExams?: () => void;
  /** 画像或笔记改了，侧栏摘要要跟着刷新。 */
  onChanged: () => void;
}

function valueOf(facts: LearningView["profile"], key: string): string | undefined {
  return facts.find((item) => item.key === key)?.value ?? undefined;
}

/** 个人资料页：头卡 → AI 对你的了解 → 学习分析 → AI 的记忆 → 复查回看。 */
export function ProfilePage({
  user,
  avatarSrc,
  capabilities,
  summary,
  focus,
  survey,
  onClose,
  onBack,
  onOpenLearning,
  onOpenNotebook,
  onOpenAnswers,
  onOpenExams,
  onChanged,
}: ProfilePageProps) {
  const { message } = AntApp.useApp();
  const [data, setData] = useState<{ learning: LearningView; notes: Note[] }>();
  const [failed, setFailed] = useState(false);
  const controller = useRef<AbortController>(undefined);
  const memory = useRef<HTMLDivElement>(null);
  const analysis = useRef<HTMLDivElement>(null);

  const reload = useCallback(() => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    return Promise.all([fetchLearning(current.signal), fetchNotes(current.signal)]).then(
      ([learning, notes]) => {
        if (current.signal.aborted) return;
        setData({ learning, notes });
        setFailed(false);
      },
      () => {
        if (!current.signal.aborted) setFailed(true);
      },
    );
  }, []);

  useEffect(() => {
    if (!capabilities.learning) return;
    void reload();
    return () => controller.current?.abort();
  }, [capabilities.learning, reload]);

  useEffect(() => {
    if (!focus || !data) return;
    (focus === "memory" ? memory : analysis).current?.scrollIntoView?.({ block: "start" });
  }, [focus, data]);

  const change = useCallback(
    async (action: () => Promise<unknown>) => {
      try {
        await action();
      } catch (error) {
        void message.error(error instanceof Error ? error.message : "操作失败");
      }
      // 失败也刷新：可能别处已经改过了，界面要和后端一致。
      await reload();
      onChanged();
    },
    [message, reload, onChanged],
  );

  const facts = data?.learning.profile;
  const card = profileCard(
    facts ? (valueOf(facts, "goal") ?? null) : summary.goal,
    data ? data.learning.exam_days_left : summary.examDaysLeft,
  );
  const meta = facts && [valueOf(facts, "stage"), valueOf(facts, "subjects")].filter(Boolean).join(" · ");
  const heroMeta = user
    ? [summary.goal?.trim() ? card.title : "", card.subtitle].filter(Boolean).join(" · ")
    : meta;

  const reviewRows: Row[] = [
    {
      key: "mistakes",
      icon: <BulbOutlined />,
      tone: "orange",
      label: "错题本",
      value: "做错的题再做一遍",
      onClick: () => onOpenLearning("mistakes"),
    },
  ];
  if (onOpenNotebook) {
    reviewRows.push({
      key: "notebook",
      icon: <BookOutlined />,
      tone: "green",
      label: "笔记本",
      value: "收藏过的段落",
      onClick: onOpenNotebook,
    });
  }
  if (onOpenAnswers) {
    reviewRows.push({
      key: "answers",
      icon: <UnorderedListOutlined />,
      tone: "blue",
      label: "答题记录",
      value: "做过的题和当时所选",
      onClick: onOpenAnswers,
    });
  }
  if (onOpenExams) {
    reviewRows.push({
      key: "exams",
      icon: <FileDoneOutlined />,
      tone: "gray",
      label: "试卷历史",
      value: "模拟考试的成绩",
      onClick: onOpenExams,
    });
  }

  return (
    <Sheet title="个人资料" onClose={onClose} onBack={onBack}>
      <div className="profile-page">
        <header className="profile-hero">
          {avatarSrc ? (
            <span className="profile-avatar profile-avatar-large profile-avatar-image">
              <img src={avatarSrc} alt="" draggable={false} />
            </span>
          ) : (
            <span className="profile-avatar profile-avatar-large">{card.initial}</span>
          )}
          <div className="profile-hero-text">
            <p className="profile-hero-title">{user?.nickname || card.title}</p>
            <p className="profile-hero-sub">{user?.email || card.subtitle}</p>
            {heroMeta && <p className="profile-hero-meta">{heroMeta}</p>}
          </div>
        </header>

        {!capabilities.learning && (
          <p className="settings-footnote">
            后端没有开启长期记忆，个人资料、AI 的记忆和学习分析都用不了。在后端开启后重启就能看到。
          </p>
        )}

        {capabilities.learning &&
          (failed ? (
            <Alert
              type="error"
              showIcon
              title="读不到学习数据，确认后端已启动并开启了记忆功能。"
            />
          ) : data ? (
            <Facts profile={data.learning.profile} noteCount={data.notes.length} change={change} />
          ) : (
            <LoadingBlock className="profile-loading" />
          ))}

        {capabilities.learning && (
          <div ref={analysis}>
            <LearningAnalysis surveyUpdatedAt={survey?.updatedAt ?? null} />
          </div>
        )}

        {capabilities.learning && survey && (
          <SettingsGroup
            title="调查问卷"
            footer="问卷里的自评会随每轮对话一起给模型，用来挑题目难度。"
            rows={[
              {
                key: "survey",
                icon: <FormOutlined />,
                tone: "blue",
                label: "个人调查问卷",
                value: statusLabel(survey.status),
                onClick: survey.onOpen,
              },
            ]}
          />
        )}

        {capabilities.learning && data && (
          <div ref={memory}>
            <MemoryManager notes={data.notes} change={change} />
          </div>
        )}

        {capabilities.learning && (
          <SettingsGroup title="复查回看" rows={reviewRows} />
        )}
      </div>
    </Sheet>
  );
}
