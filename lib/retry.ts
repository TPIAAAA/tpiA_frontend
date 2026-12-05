/** Retry-After 可以是秒數或 HTTP 日期（RFC 9110）。 */
export function parseRetryAfter(
  value: string | null,
  now = Date.now(),
): number | null {
  if (!value?.trim()) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Math.max(1, Number(trimmed));
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(1, Math.ceil((date - now) / 1000));
}
export function waitText(seconds: number) {
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.ceil(seconds / 60);
  return minutes < 60
    ? `${minutes} 分鐘`
    : `${Math.floor(minutes / 60)} 小時${minutes % 60 ? ` ${minutes % 60} 分鐘` : ""}`;
}
