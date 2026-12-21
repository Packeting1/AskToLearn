import { BuiltinActionType, type ActionEvent } from "@openuidev/react-lang";

/** 界面里的按钮点击翻成应用能做的事：当作学生的下一条提问，或打开一个外部网页。 */
export type GenerativeAction = { kind: "ask"; text: string } | { kind: "open"; url: string };

const MAX_STATE_CHARS = 400;

function plain(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(plain).join("、");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** 表单里学生填的值，写成「名称=值，…」；`@ToAssistant` 在表单里时才带上。 */
function formSummary(event: ActionEvent): string {
  const form = event.formName ? event.formState?.[event.formName] : undefined;
  if (form === null || typeof form !== "object") return "";
  const parts: string[] = [];
  for (const [name, field] of Object.entries(form)) {
    const raw = field !== null && typeof field === "object" && "value" in field ? field.value : field;
    const value = plain(raw);
    if (value !== "") parts.push(`${name}=${value}`);
  }
  return parts.join("，").slice(0, MAX_STATE_CHARS);
}

/** 只放行 https：模型写的地址不能把学生带去 `javascript:`、`file:` 之类的地方。 */
function httpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function actionOf(event: ActionEvent): GenerativeAction | undefined {
  if (event.type === BuiltinActionType.OpenUrl) {
    const url = httpsUrl(event.params.url);
    return url ? { kind: "open", url } : undefined;
  }
  if (event.type !== BuiltinActionType.ContinueConversation) return undefined;
  const text = event.humanFriendlyMessage.trim();
  if (!text) return undefined;
  const state = formSummary(event);
  return { kind: "ask", text: state ? `${text}\n（${state}）` : text };
}
