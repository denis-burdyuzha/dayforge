import { type LeagueReportReason, REPORT_REASONS } from "@/entities/league";

const MAX_REASON = 200;

/** The text the server stores: «Невероятные результаты: комментарий» (≤ 200) */
export function buildReportReason(reason: LeagueReportReason, comment: string): string {
  const label = REPORT_REASONS.find((r) => r.id === reason)?.label ?? "Другое";
  const extra = comment.trim().replace(/\s+/g, " ");
  return (extra ? `${label}: ${extra}` : label).slice(0, MAX_REASON);
}

export function reportErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("ALREADY_REPORTED")) return "Ты уже пожаловался на этого игрока на этой неделе";
  if (msg.includes("RATE_LIMIT")) return "Слишком много жалоб за сутки — попробуй завтра";
  if (msg.includes("NOT_IN_GROUP")) return "Этот игрок не в твоей группе этой недели";
  return "Не удалось отправить жалобу — попробуй ещё раз";
}
