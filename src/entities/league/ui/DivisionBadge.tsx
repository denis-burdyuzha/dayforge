import type { CSSProperties } from "react";

import { type DivisionId, DIVISIONS } from "../model/leagueTypes";
import styles from "./League.module.scss";

/** Mythic without an aspect: a neutral violet */
const MYTHIC_FALLBACK = "#b18cff";

/**
 * The division mark: a shield of the division colour (mythic — a shimmering gradient of the player's aspect colour)
 * with the division number in Roman numerals.
 */
export function DivisionBadge({
  division,
  aspectColor,
  size = 40,
  className,
}: {
  division: DivisionId;
  aspectColor?: string | null;
  size?: number;
  className?: string;
}) {
  const info = DIVISIONS[division];
  const color = info.color ?? aspectColor ?? MYTHIC_FALLBACK;
  const style = { "--division-color": color, width: size, height: size } as CSSProperties;
  return (
    <span
      className={[styles.division, info.color ? "" : styles.mythic, className ?? ""].join(" ")}
      style={style}
      role="img"
      aria-label={`Дивизион: ${info.name}`}
      data-testid="division-badge"
      data-division={division}
    >
      <svg viewBox="0 0 40 44" aria-hidden="true">
        <path
          className={styles.divisionShield}
          d="M20 2 L37 8 V21 C37 31 29.5 38.5 20 42 C10.5 38.5 3 31 3 21 V8 Z"
        />
        <text x="20" y="27" textAnchor="middle" className={styles.divisionNumber}>
          {["I", "II", "III", "IV", "V"][division - 1]}
        </text>
      </svg>
    </span>
  );
}
