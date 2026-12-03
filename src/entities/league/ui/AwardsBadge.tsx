import { Handshake, Swords, Trophy } from "lucide-react";
import { useState } from "react";

import { Drawer } from "@/shared/ui/Drawer/ui/Drawer";

import type { LeagueAward } from "../model/leagueTypes";
import { romanPlace, weekRangeLabel } from "../model/leagueView";
import styles from "./League.module.scss";

/** Seals of challenges and alliances (entities/challenge `Seals`, kept structural here) */
export interface AwardSeals {
  duelWin: number;
  alliance: number;
}

/**
 * «🏆 ×N» — the winner's marks of the league weeks plus the seals of won challenges and successful alliances. The tap
 * opens a sheet: with `awards` — the list of weeks (week, place); with only `count` (a friend: the server shares the
 * number) — the count; then «Печати вызова: N», «Печати союза: N». Nothing when N = 0.
 */
export function AwardsBadge({
  awards,
  count,
  seals,
}: {
  awards?: LeagueAward[];
  count?: number;
  seals?: AwardSeals | null | undefined;
}) {
  const [open, setOpen] = useState(false);
  const weeks = awards?.length ?? count ?? 0;
  const duels = seals?.duelWin ?? 0;
  const alliances = seals?.alliance ?? 0;
  const n = weeks + duels + alliances;
  if (n <= 0) return null;

  return (
    <>
      <button
        type="button"
        className={[styles.awards, styles.awardsButton].join(" ")}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`Награды: ${n}`}
        data-testid="awards-badge"
      >
        <Trophy size={16} aria-hidden="true" className={styles.awardsIcon} />
        <span>×{n}</span>
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Награды" side="bottom">
        <ul className={styles.awardsList} data-testid="awards-list">
          {awards
            ? awards.map((a) => (
                <li key={a.weekStart} className={styles.awardsItem}>
                  <span className={styles.awardsPlace} data-place={a.place}>
                    <Trophy size={18} aria-hidden="true" />
                    {romanPlace(a.place)}
                  </span>
                  <span>Неделя {weekRangeLabel(a.weekStart)}</span>
                  <span className={styles.muted}>{a.place} место</span>
                </li>
              ))
            : weeks > 0 && (
                <li className={styles.awardsItem}>
                  <span className={styles.awardsPlace} data-place={1}>
                    <Trophy size={18} aria-hidden="true" />
                  </span>
                  <span>Победы в неделях лиги</span>
                  <span>{weeks}</span>
                </li>
              )}
          {duels > 0 && (
            <li className={styles.awardsItem} data-testid="awards-duel-seals">
              <span className={styles.awardsPlace} style={{ color: "#f5c542" }}>
                <Swords size={18} aria-hidden="true" />
              </span>
              <span>Печати вызова: {duels}</span>
              <span />
            </li>
          )}
          {alliances > 0 && (
            <li className={styles.awardsItem} data-testid="awards-alliance-seals">
              <span className={styles.awardsPlace} style={{ color: "#5eead4" }}>
                <Handshake size={18} aria-hidden="true" />
              </span>
              <span>Печати союза: {alliances}</span>
              <span />
            </li>
          )}
        </ul>
      </Drawer>
    </>
  );
}
