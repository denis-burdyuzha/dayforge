import { Flame, Snowflake, X } from "lucide-react";

import { DAYS, pluralRu } from "@/shared/lib/plural";

import type { StreakDay, StreakDayStatus } from "../../model/streakTypes";
import styles from "./Streak.module.scss";

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const STATUS_LABEL: Record<StreakDayStatus, string> = {
  done: "сдан",
  frozen: "заморожен",
  missed: "пропущен",
  today: "сегодня, ещё не сдан",
  future: "впереди",
};

/** Flame + the number of days in a row */
export function StreakBadge({
  value,
  active = true,
  className,
}: {
  value: number;
  /** false — today is not done yet: the flame is dimmed */
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className={[styles.badge, active ? styles.badgeActive : "", className ?? ""].join(" ")}
      aria-label={`Серия: ${value} ${pluralRu(value, DAYS)} подряд`}
      data-testid="streak-badge"
    >
      <Flame size={16} aria-hidden="true" />
      <span className={styles.badgeValue}>{value}</span>
    </span>
  );
}

/** One circle of the week: done — flame, frozen — snowflake, missed — cross, today — outline, future — pale */
export function StreakDot({
  status,
  isToday = false,
}: {
  status: StreakDayStatus;
  /** today's circle (done today keeps the outline) */
  isToday?: boolean;
}) {
  return (
    <span
      className={styles.dot}
      data-status={status}
      data-today={isToday ? "true" : undefined}
      aria-hidden="true"
    >
      {status === "done" && <Flame size={14} strokeWidth={2.5} />}
      {status === "frozen" && <Snowflake size={14} strokeWidth={2.5} />}
      {status === "missed" && <X size={12} strokeWidth={3} />}
    </span>
  );
}

/** The index of today in the week: the «today» circle, else the last day that is not in the future (done today) */
function todayIndex(days: readonly StreakDay[]): number {
  const t = days.findIndex((d) => d.status === "today");
  if (t >= 0) return t;
  let last = -1;
  days.forEach((d, i) => {
    if (d.status !== "future") last = i;
  });
  return last;
}

/** «Неделя»: 7 circles Mon–Sun with the weekday under each */
export function StreakWeek({ days, className }: { days: StreakDay[]; className?: string }) {
  if (days.length !== 7) return null;
  const today = todayIndex(days);
  return (
    <ol
      className={[styles.week, className ?? ""].join(" ")}
      aria-label="Неделя"
      data-testid="streak-week"
    >
      {days.map((d, i) => (
        <li key={d.date} className={styles.day} data-status={d.status}>
          <StreakDot status={d.status} isToday={i === today} />
          <span className={[styles.dayLabel, i === today ? styles.dayLabelToday : ""].join(" ")}>
            {WEEKDAYS[i]}
          </span>
          <span className={styles.srOnly}>{STATUS_LABEL[d.status]}</span>
        </li>
      ))}
    </ol>
  );
}

/** The legend of the circles (the explanation sheet) */
export function StreakLegend() {
  const items: Array<[StreakDayStatus, boolean, string]> = [
    ["done", false, "Отчёт сдан"],
    ["done", true, "Сегодня засчитано"],
    ["today", true, "Сегодня — ещё не сдан"],
    ["frozen", false, "Заморозка закрыла пропуск"],
    ["missed", false, "Пропуск"],
    ["future", false, "Впереди"],
  ];
  return (
    <ul className={styles.legend} data-testid="streak-legend">
      {items.map(([status, isToday, text]) => (
        <li key={text} className={styles.legendItem}>
          <span className={styles.legendDot} data-status={status}>
            <StreakDot status={status} isToday={isToday} />
          </span>
          {text}
        </li>
      ))}
    </ul>
  );
}
