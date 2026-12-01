import { type ProfileItem, saveProfile } from "../../lib/learning";
import { InlineEdit } from "../LearningControls";
import { SettingsSection } from "../settings/Rows";

/** 和后端 `MAX_PROFILE_CHARS` 一致，超了后端会拒绝。 */
const PROFILE_MAX = 200;

interface FactsProps {
  profile: ProfileItem[];
  noteCount: number;
  /** 执行一次修改，之后刷新；失败由调用方提示。 */
  change: (action: () => Promise<unknown>) => Promise<void>;
}

/** 「AI 对你的了解」：画像七项，点一下就地改。 */
export function Facts({ profile, noteCount, change }: FactsProps) {
  return (
    <SettingsSection
      title="AI 对你的了解"
      footer={
        noteCount > 0
          ? `AI 还记住了 ${noteCount} 条笔记，在下面的「AI 的记忆」里。`
          : "做题和聊天时 AI 知道的事都在这儿，点什么就能改。"
      }
    >
      <div className="settings-group">
        {profile.map((item) => (
          <div key={item.key} className="settings-fact">
            <span className="learner-label">{item.label}</span>
            <InlineEdit
              value={item.value ?? ""}
              placeholder="还不知道"
              maxLength={PROFILE_MAX}
              label={item.label}
              onSave={(value) => void change(() => saveProfile(item.key, value))}
            />
          </div>
        ))}
      </div>
    </SettingsSection>
  );
}
