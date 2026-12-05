import { addDays, getUserDayDate } from "@/shared/lib/userDay";

/** «сегодня» / «вчера» / «N дн. назад» by the user's days; «ещё не занимался» without a practice */
export function lastPracticeLabel(
  lastPracticedAt: string | null,
  today: string,
  dayStartTime: string,
): string {
  if (!lastPracticedAt) return "ещё не занимался";
  const day = getUserDayDate(new Date(lastPracticedAt), dayStartTime);
  const days = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000,
  );
  if (days <= 0) return "сегодня";
  if (days === 1) return "вчера";
  const mod10 = days % 10;
  const mod100 = days % 100;
  const noun =
    mod10 === 1 && mod100 !== 11
      ? "день"
      : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
        ? "дня"
        : "дней";
  return `${days} ${noun} назад`;
}

/** The 7 user days ending today, oldest first, with the short weekday («Пн») */
export function lastSevenDays(today: string): { date: string; weekday: string }[] {
  const fmt = new Intl.DateTimeFormat("ru-RU", { weekday: "short", timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    const label = fmt.format(new Date(`${date}T00:00:00Z`)).replace(".", "");
    return { date, weekday: label[0]!.toUpperCase() + label.slice(1) };
  });
}

/** «1,5 ч» / «12 ч» — total hours of the sheet, one decimal at most */
export function formatTotalHours(hours: number): string {
  return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(hours)} ч`;
}
