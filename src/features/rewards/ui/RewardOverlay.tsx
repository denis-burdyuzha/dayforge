import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef } from "react";

import {
  ATTRIBUTE_COLORS,
  ATTRIBUTE_LABELS_RU,
  isAttributeKey,
} from "@/entities/character/model/aspect";
import { RELIC_THRESHOLDS, romanTier } from "@/entities/character/model/relics";
import { getSkillColor } from "@/entities/character/model/skillPresentation";
import { AttributeRune } from "@/entities/character/ui/AttributeRuneRing";
import { Relic, relicMaterialColor } from "@/entities/character/ui/Relic";
import { Button } from "@/shared/ui/Button/ui/Button";
import { type ImpactHandle, ImpactLayer, impactVibrate, shakeElement } from "@/shared/ui/impact";
import { LevelUp } from "@/shared/ui/LevelUp/ui/LevelUp";

import type { Reward } from "../model/useRewardQueue";
import styles from "./RewardOverlay.module.scss";

/** The current reward of the queue: LevelUp, «Получена реликвия» or «Сила 11 → 12» */
export function RewardOverlay({ reward, onNext }: { reward: Reward | null; onNext: () => void }) {
  if (!reward) return null;
  if (reward.kind === "level") return <LevelUp level={reward.level} onComplete={onNext} />;
  if (reward.kind === "attributes") return <AttributeReward reward={reward} onNext={onNext} />;
  return (
    <RelicReward
      key={`${reward.relic.skillId}-${reward.relic.tier}`}
      reward={reward}
      onNext={onNext}
    />
  );
}

function RelicReward({
  reward,
  onNext,
}: {
  reward: Extract<Reward, { kind: "relic" }>;
  onNext: () => void;
}) {
  const { relic } = reward;
  const reduce = useReducedMotion() ?? false;
  const impact = useRef<ImpactHandle>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const relicRef = useRef<HTMLDivElement>(null);
  const attr =
    relic.primaryAttribute && isAttributeKey(relic.primaryAttribute)
      ? relic.primaryAttribute
      : null;
  const material = relicMaterialColor(relic.tier, getSkillColor(attr));

  // the hit when the relic lands (~0.4 s): particles of the material colour, shockwave, flash, shake;
  // mythic — a second hit 250 ms later
  useEffect(() => {
    if (reduce) return;
    const hit = (strength: number) => {
      const r = relicRef.current?.getBoundingClientRect();
      if (!r) return;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      impact.current?.flash(material, 0.45 * strength);
      impact.current?.shockwave(x, y, material, 200 * strength);
      impact.current?.burst(x, y, {
        count: Math.round(24 * strength),
        colors: [material, "#ffffff"],
      });
      shakeElement(contentRef.current, 8 * strength);
    };
    const timers = [
      window.setTimeout(() => {
        hit(1);
        impactVibrate();
      }, 420),
    ];
    if (relic.tier === 4) timers.push(window.setTimeout(() => hit(1.2), 670));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [reduce, material, relic.tier]);

  const text = `Реликвия ${romanTier(relic.tier)} · ${relic.skillName} · ${RELIC_THRESHOLDS[relic.tier]} часов`;

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="relic-reward-title"
      data-testid="relic-reward"
    >
      <div ref={contentRef} className={styles.content}>
        <p id="relic-reward-title" className={styles.label}>
          Получена реликвия
        </p>
        <motion.div
          ref={relicRef}
          className={styles.relic}
          data-testid="relic-reward-relic"
          {...(reduce
            ? {
                initial: { opacity: 0 },
                animate: { opacity: 1 },
                transition: { duration: 0.3 },
              }
            : {
                // falls from above spinning (0–0.42 s), then slams in: 1.45 → 0.92 → 1.04 → 1
                initial: { y: -300, rotate: -240, scale: 0.5, opacity: 0 },
                animate: {
                  y: [-300, 0, 0, 0, 0],
                  rotate: [-240, 0, 0, 0, 0],
                  scale: [0.5, 1.45, 0.92, 1.04, 1],
                  opacity: [0, 1, 1, 1, 1],
                },
                transition: { duration: 0.75, times: [0, 0.56, 0.72, 0.86, 1], ease: "easeOut" },
              })}
        >
          <Relic
            tier={relic.tier}
            skillName={relic.skillName}
            primaryAttribute={relic.primaryAttribute}
            iconKey={relic.icon}
            size={96}
          />
        </motion.div>
        <motion.p
          className={styles.text}
          data-testid="relic-reward-text"
          initial={reduce ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: reduce ? 0 : 0.6 }}
        >
          {text}
        </motion.p>
        <Button autoFocus onClick={onNext} data-testid="relic-reward-next">
          Дальше
        </Button>
      </div>
      <ImpactLayer ref={impact} />
    </div>
  );
}

/** The attributes whose value went up with this credit: a rune and «Сила 11 → 12» each, soft (no hit) */
function AttributeReward({
  reward,
  onNext,
}: {
  reward: Extract<Reward, { kind: "attributes" }>;
  onNext: () => void;
}) {
  const reduce = useReducedMotion() ?? false;
  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="attribute-reward-title"
      data-testid="attribute-reward"
    >
      <div className={styles.content}>
        <p id="attribute-reward-title" className={styles.label}>
          {reward.growth.length > 1 ? "Характеристики выросли" : "Характеристика выросла"}
        </p>
        <ul className={styles.attrList}>
          {reward.growth.map((g, i) => (
            <motion.li
              key={g.attribute}
              className={styles.attrRow}
              data-testid="attribute-reward-row"
              initial={reduce ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: reduce ? 0 : 0.1 + i * 0.12 }}
            >
              <AttributeRune attribute={g.attribute} value={g.to} size={32} />
              <span>
                {ATTRIBUTE_LABELS_RU[g.attribute]} {g.from} →{" "}
                <strong style={{ color: ATTRIBUTE_COLORS[g.attribute] }}>{g.to}</strong>
              </span>
            </motion.li>
          ))}
        </ul>
        <Button autoFocus onClick={onNext} data-testid="attribute-reward-next">
          Дальше
        </Button>
      </div>
    </div>
  );
}
