import { Trophy } from "lucide-react";
import { useState } from "react";

import { Drawer } from "@/shared/ui/Drawer/ui/Drawer";

import type { LeagueAward } from "../model/leagueTypes";
import { romanPlace, weekRangeLabel } from "../model/leagueView";
import styles from "./League.module.scss";

/**
 * «🏆 ×N» — the winner's marks of the league weeks. With `awards` the tap opens a sheet with the list (week, place);
 * with only `count` (a friend: the server shares the number) it is a plain label. Nothing when N = 0.
 */
export function AwardsBadge({ awards, count }: { awards?: LeagueAward[]; count?: number }) {
  const [open, setOpen] = useState(false);
  const n = awards?.length ?? count ?? 0;
  if (n <= 0) return null;

  const label = (
    <>
      <Trophy size={16} aria-hidden="true" className={styles.awardsIcon} />
      <span>×{n}</span>
    </>
  );

  if (!awards) {
    return (
      <span
        className={styles.awards}
        aria-label={`Побед в неделях лиги: ${n}`}
        data-testid="awards-badge"
      >
        {label}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className={[styles.awards, styles.awardsButton].join(" ")}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`Побед в неделях лиги: ${n}`}
        data-testid="awards-badge"
      >
        {label}
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Победы в лиге" side="bottom">
        <ul className={styles.awardsList} data-testid="awards-list">
          {awards.map((a) => (
            <li key={a.weekStart} className={styles.awardsItem}>
              <span className={styles.awardsPlace} data-place={a.place}>
                <Trophy size={18} aria-hidden="true" />
                {romanPlace(a.place)}
              </span>
              <span>Неделя {weekRangeLabel(a.weekStart)}</span>
              <span className={styles.muted}>{a.place} место</span>
            </li>
          ))}
        </ul>
      </Drawer>
    </>
  );
}
