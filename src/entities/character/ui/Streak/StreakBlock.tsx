import { Flame } from "lucide-react";
import { useState } from "react";

import { DAYS, pluralRu } from "@/shared/lib/plural";
import { Drawer } from "@/shared/ui/Drawer/ui/Drawer";

import { type Streak, streakHint } from "../../model/streakTypes";
import { StreakLegend, StreakWeek } from "./Streak";
import styles from "./StreakBlock.module.scss";

/**
 * The streak on the home page: «Серия: N дней» (or «Серия не начата»), the record, the week row with weekdays, a hint;
 * a tap opens a sheet that explains the streak and the circles.
 */
export function StreakBlock({ streak }: { streak: Streak }) {
  const [open, setOpen] = useState(false);
  const started = streak.current > 0;
  return (
    <>
      <button
        type="button"
        className={styles.block}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        data-testid="streak-block"
      >
        <span className={styles.head}>
          <Flame
            size={20}
            className={started ? styles.flame : styles.flameOff}
            aria-hidden="true"
          />
          <span className={styles.title} data-testid="streak-title">
            {started
              ? `Серия: ${streak.current} ${pluralRu(streak.current, DAYS)}`
              : "Серия не начата"}
          </span>
        </span>
        {streak.longest > streak.current && (
          <span className={styles.record} data-testid="streak-record">
            Рекорд: {streak.longest}
          </span>
        )}
        <StreakWeek days={streak.week} />
        <span className={styles.hint} data-testid="streak-hint">
          {streakHint(streak)}
        </span>
      </button>

      <Drawer open={open} onClose={() => setOpen(false)} title="Серия" side="bottom">
        <div className={styles.sheet} data-testid="streak-sheet">
          <p className={styles.explain}>
            Серия — дни подряд со сданным вечерним отчётом. Один пропуск в неделю автоматически
            закрывает заморозка ❄. Твой прогресс персонажа не сгорает никогда.
          </p>
          <StreakLegend />
        </div>
      </Drawer>
    </>
  );
}
