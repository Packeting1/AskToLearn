import type { ConversationSubject, ConversationSummary } from "./history";

/** 四个学科的显示名（侧栏分组标题和徽标都用它）。 */
export const SUBJECT_LABELS: Record<ConversationSubject, string> = {
  politics: "政治",
  math2: "数学二",
  english2: "英语二",
  cs408: "408",
};

/** 没有分类的会话放在最后这一组。 */
export const UNCLASSIFIED_LABEL = "未分类";
/** 后端给了学科但没给考点时的兜底标题。 */
export const UNTITLED_TOPIC_LABEL = "其他考点";
/** 折叠状态存 localStorage 的键（只存收起的组，默认全展开）。 */
import { scopedStorageKey } from "./userScope";

export const COLLAPSED_STORAGE_KEY = "asktolearn.groups.collapsed";

export interface TopicGroup {
  /** 考点名（空串表示后端没给考点）。 */
  topic: string;
  /** 显示用的标题：考点名，或者 `UNTITLED_TOPIC_LABEL`。 */
  label: string;
  items: ConversationSummary[];
  /** 这一组里最新的更新时间（排序用）。 */
  updatedAt: number;
}

export interface SubjectGroup {
  subject: ConversationSubject;
  label: string;
  topics: TopicGroup[];
  /** 已经加载出来的会话数（分组标题右边的数字）。 */
  count: number;
  updatedAt: number;
}

export interface ConversationGroups {
  /** 置顶的会话，后置顶的在前；不再出现在下面的学科组里。 */
  pinned: ConversationSummary[];
  /** 按组内最近更新时间排的学科组。 */
  subjects: SubjectGroup[];
  /** 没有分组的会话（旧记录、旧后端、判成 other），按最近更新排。 */
  unclassified: ConversationSummary[];
  /** 有任何一条会话带分类才为真；为假时侧栏退回原来的「最近」平铺列表。 */
  classified: boolean;
}

function newest(items: ConversationSummary[]): number {
  return items.reduce((latest, item) => Math.max(latest, item.updatedAt), 0);
}

/** 认识的学科：库里被改坏、写了别的值时按未分类处理，不让分组标题变成空白。 */
const KNOWN_SUBJECTS = new Set<string>(Object.keys(SUBJECT_LABELS));

function byUpdatedDesc(a: ConversationSummary, b: ConversationSummary): number {
  return b.updatedAt - a.updatedAt;
}

/**
 * 把已经加载出来的会话按「学科 → 考点」分组（纯函数，不动输入）。
 * 学科按组内最近更新时间排，考点同理，组内的会话也按最近更新排；
 * 没有分类的单独一组，由调用方放在最后。
 */
export function groupConversations(all: ConversationSummary[]): ConversationGroups {
  const pinned = all
    .filter((item) => item.pinned !== undefined)
    .sort((a, b) => (b.pinned ?? 0) - (a.pinned ?? 0));
  const items = all.filter((item) => item.pinned === undefined);
  const bySubject = new Map<ConversationSubject, Map<string, ConversationSummary[]>>();
  const unclassified: ConversationSummary[] = [];
  for (const item of items) {
    const subject = item.subject;
    if (!subject || !KNOWN_SUBJECTS.has(subject)) {
      unclassified.push(item);
      continue;
    }
    let topics = bySubject.get(subject);
    if (!topics) {
      topics = new Map<string, ConversationSummary[]>();
      bySubject.set(subject, topics);
    }
    const topic = item.topic?.trim() ?? "";
    const bucket = topics.get(topic);
    if (bucket) bucket.push(item);
    else topics.set(topic, [item]);
  }

  const subjects: SubjectGroup[] = [...bySubject.entries()].map(([subject, topics]) => {
    const topicGroups: TopicGroup[] = [...topics.entries()].map(([topic, list]) => ({
      topic,
      label: topic || UNTITLED_TOPIC_LABEL,
      items: [...list].sort(byUpdatedDesc),
      updatedAt: newest(list),
    }));
    topicGroups.sort((a, b) => b.updatedAt - a.updatedAt);
    const all = [...topics.values()].flat();
    return {
      subject,
      label: SUBJECT_LABELS[subject],
      topics: topicGroups,
      count: all.length,
      updatedAt: newest(all),
    };
  });
  subjects.sort((a, b) => b.updatedAt - a.updatedAt);
  unclassified.sort(byUpdatedDesc);
  return { pinned, subjects, unclassified, classified: subjects.length > 0 };
}

/** 学科组的折叠键。 */
export function subjectKey(subject: ConversationSubject): string {
  return `subject:${subject}`;
}

/** 考点组的折叠键（考点名进键，重名不会串）。 */
export function topicKey(subject: ConversationSubject, topic: string): string {
  return `topic:${subject}:${topic}`;
}

/** 未分类那一组的折叠键。 */
export const UNCLASSIFIED_KEY = "subject:unclassified";

/** 这条会话落在哪些组里（用来把当前会话所在的学科 / 考点展开）；置顶的不在任何学科组里。 */
export function groupKeysOf(item: ConversationSummary | undefined): string[] {
  if (item?.pinned !== undefined) return [];
  if (!item?.subject) return [UNCLASSIFIED_KEY];
  return [subjectKey(item.subject), topicKey(item.subject, item.topic?.trim() ?? "")];
}

/** 读 localStorage 里收起的组；读不出来就当全部展开。 */
export function loadCollapsed(storage?: Pick<Storage, "getItem">): string[] {
  try {
    const target = storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
    const raw = target?.getItem(scopedStorageKey(COLLAPSED_STORAGE_KEY));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

/** 写回收起的组；存储不可用（隐私模式）就静默放弃。 */
export function saveCollapsed(keys: string[], storage?: Pick<Storage, "setItem">): void {
  try {
    const target = storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
    target?.setItem(scopedStorageKey(COLLAPSED_STORAGE_KEY), JSON.stringify(keys));
  } catch {
    // 存不下也没关系，下次还是默认全展开。
  }
}
