import { useId, useState } from "react";

import { type Relic as RelicData, relicTooltip } from "../../model/relics";
import { Relic } from "./Relic";
import styles from "./RelicRow.module.scss";

/**
 * Up to 3 relics in a row: floating ±3 px (3.6 s, own phase each; still with reduced motion), a tap shows the
 * relic's line under the row. `compact` — small static icons for lists (no float, no tap).
 */
export function RelicRow({
  relics,
  size,
  compact = false,
  className,
}: {
  relics: readonly RelicData[];
  size: number;
  compact?: boolean;
  className?: string | undefined;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const tipId = useId();
  if (relics.length === 0) return null;

  if (compact) {
    return (
      <span className={[styles.compact, className ?? ""].join(" ")} data-testid="relic-row-compact">
        {relics.map((r) => (
          <Relic
            key={r.skillId}
            tier={r.tier}
            skillName={r.skillName}
            primaryAttribute={r.primaryAttribute}
            iconKey={r.icon}
            size={size}
          />
        ))}
      </span>
    );
  }

  const selected = open !== null ? relics[open] : undefined;
  return (
    <div className={[styles.wrap, className ?? ""].join(" ")} data-testid="relic-row">
      <div className={styles.row}>
        {relics.map((r, i) => (
          <button
            key={r.skillId}
            type="button"
            className={styles.item}
            style={{ animationDelay: `${-i * 1.2}s` }}
            onClick={() => setOpen((v) => (v === i ? null : i))}
            aria-expanded={open === i}
            aria-describedby={open === i ? tipId : undefined}
            data-testid="relic-item"
          >
            <Relic
              tier={r.tier}
              skillName={r.skillName}
              primaryAttribute={r.primaryAttribute}
              iconKey={r.icon}
              size={size}
            />
          </button>
        ))}
      </div>
      {selected && (
        <p id={tipId} className={styles.tip} role="status" data-testid="relic-tip">
          {relicTooltip(selected)}
        </p>
      )}
    </div>
  );
}
