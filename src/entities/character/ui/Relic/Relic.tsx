import { useId } from "react";

import { isAttributeKey } from "../../model/aspect";
import { RELIC_NAMES, type RelicTier, romanTier } from "../../model/relics";
import { getSkillColor } from "../../model/skillPresentation";
import { SkillGlyph } from "../SkillBadge/SkillIcon";
import styles from "./Relic.module.scss";
import {
  RELIC_FACETS,
  RELIC_MATERIAL,
  RELIC_OUTLINE,
  RELIC_TABLE,
  RELIC_TABLE_SHARE,
  shadeFacet,
} from "./relicGeometry";

export interface RelicProps {
  /** 0 — no relic yet: an empty grey cut */
  tier: 0 | RelicTier;
  skillName: string;
  primaryAttribute: string | null;
  iconKey?: string | null | undefined;
  /** 24 (cards), 36 (character), 96 (overlay) */
  size: number;
  className?: string | undefined;
  /** decorative copies (the label is elsewhere) */
  decorative?: boolean;
}

/**
 * A skill relic: the shared low-poly crystal cut, material by tier (I bronze, II silver, III gold, IV mythic — the
 * attribute colour with a slow hue shimmer and a glow), the skill icon on the dark table in the middle.
 */
export function Relic({
  tier,
  skillName,
  primaryAttribute,
  iconKey,
  size,
  className,
  decorative = false,
}: RelicProps) {
  const gradId = useId();
  const attr = primaryAttribute && isAttributeKey(primaryAttribute) ? primaryAttribute : null;
  const attrColor = getSkillColor(attr);
  const base = tier === 0 ? "#3a3f4b" : tier === 4 ? attrColor : RELIC_MATERIAL[tier];
  const label =
    tier === 0
      ? `${skillName}: реликвии пока нет`
      : `Реликвия ${romanTier(tier)} (${RELIC_NAMES[tier].name.toLowerCase()}) · ${skillName}`;
  const glyphSize = Math.max(10, Math.round(size * RELIC_TABLE_SHARE * 0.78));

  return (
    <span
      className={[styles.relic, className ?? ""].filter(Boolean).join(" ")}
      style={{ width: size, height: size, ["--relic-glow" as string]: attrColor }}
      data-tier={tier}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
    >
      <svg
        className={styles.cut}
        viewBox="0 0 100 100"
        width={size}
        height={size}
        aria-hidden="true"
      >
        {tier === 4 && (
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0.55" />
              <stop offset="0.5" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="1" stopColor="#000000" stopOpacity="0.25" />
            </linearGradient>
          </defs>
        )}
        <g className={tier === 4 ? styles.mythicFacets : undefined}>
          {RELIC_FACETS.map((f, i) => (
            <polygon
              key={i}
              points={f.points}
              fill={shadeFacet(base, tier === 0 ? f.light * 0.4 : f.light)}
              stroke={shadeFacet(base, 0.6)}
              strokeOpacity={tier === 0 ? 0.25 : 0.35}
              strokeWidth={0.6}
              strokeLinejoin="round"
            />
          ))}
        </g>
        {tier === 4 && <polygon points={RELIC_OUTLINE} fill={`url(#${gradId})`} />}
        <polygon
          points={RELIC_OUTLINE}
          fill="none"
          stroke={tier === 0 ? "#565c6b" : shadeFacet(base, -0.5)}
          strokeWidth={1.4}
          strokeLinejoin="round"
        />
        <polygon points={RELIC_TABLE} fill="#0e1018" fillOpacity={tier === 0 ? 0.6 : 0.88} />
      </svg>
      <span className={styles.glyph} style={{ opacity: tier === 0 ? 0.45 : 1 }}>
        <SkillGlyph
          name={skillName}
          primaryAttribute={attr}
          iconKey={iconKey}
          iconSize={glyphSize}
          color={tier === 0 ? "#8a90a0" : attrColor}
        />
      </span>
    </span>
  );
}
