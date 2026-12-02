/** 等待 / 思考用时的口语写法：7 秒、1 分 5 秒。 */
export function durationLabel(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} 秒`;
  const rest = total % 60;
  return rest === 0 ? `${Math.floor(total / 60)} 分` : `${Math.floor(total / 60)} 分 ${rest} 秒`;
}

/** 等首个字期间的提示；不到 1 秒不报数，免得一闪而过。 */
export function waitingLabel(seconds: number): string {
  return seconds >= 1 ? `思考中… ${durationLabel(seconds)}` : "思考中…";
}

/** 思考过程的标题：进行中显示已用时，结束后留下总用时；没亲眼见过的（历史会话）只写「思考过程」。 */
export function thinkingTitle(active: boolean, seconds: number): string {
  if (active) return waitingLabel(seconds);
  return seconds >= 1 ? `思考了 ${durationLabel(seconds)}` : "思考过程";
}
