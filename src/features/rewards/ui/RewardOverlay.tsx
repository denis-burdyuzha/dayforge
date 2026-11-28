import { motion, useReducedMotion } from "framer-motion";

import { RELIC_THRESHOLDS, romanTier } from "@/entities/character/model/relics";
import { Relic } from "@/entities/character/ui/Relic";
import { Button } from "@/shared/ui/Button/ui/Button";
import { LevelUp } from "@/shared/ui/LevelUp/ui/LevelUp";

import type { Reward } from "../model/useRewardQueue";
import styles from "./RewardOverlay.module.scss";

/** The current reward of the queue: LevelUp or «Получена реликвия» */
export function RewardOverlay({ reward, onNext }: { reward: Reward | null; onNext: () => void }) {
  if (!reward) return null;
  if (reward.kind === "level") return <LevelUp level={reward.level} onComplete={onNext} />;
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
  const reduce = useReducedMotion();
  const text = `Реликвия ${romanTier(relic.tier)} · ${relic.skillName} · ${RELIC_THRESHOLDS[relic.tier]} часов`;

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="relic-reward-title"
      data-testid="relic-reward"
    >
      <div className={styles.content}>
        <p id="relic-reward-title" className={styles.label}>
          Получена реликвия
        </p>
        <motion.div
          className={styles.relic}
          initial={reduce ? false : { y: 160, scale: 0.2, rotate: -40, opacity: 0 }}
          animate={{ y: 0, scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: "spring", stiffness: 140, damping: 14, delay: 0.1 }}
        >
          <motion.span
            className={styles.burst}
            aria-hidden="true"
            initial={reduce ? false : { scale: 0.3, opacity: 0.9 }}
            animate={{ scale: 1.9, opacity: 0 }}
            transition={{ duration: 0.9, delay: 0.45, ease: "easeOut" }}
          />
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
    </div>
  );
}
