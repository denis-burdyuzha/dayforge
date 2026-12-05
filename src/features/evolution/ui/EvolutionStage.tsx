import { motion } from "framer-motion";
import { type ReactNode, useMemo } from "react";

import type { AvatarParams } from "@/entities/character/model/avatarTypes";
import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";

import styles from "./EvolutionReplay.module.scss";

/** What the frame shows on entry (several can apply: a new form often comes with a level and an aspect) */
export interface StageEffects {
  intro: boolean;
  tier: boolean;
  level: boolean;
  aspect: boolean;
}

interface EvolutionStageProps {
  avatarSize: number;
  params: AvatarParams;
  /** the previous frame's avatar — the «было» of a new form */
  prevParams: AvatarParams | null;
  effects: StageEffects;
  /** aspect / class colour of the effects */
  color: string;
  reduce: boolean;
  /** restarts the animations on every frame (re)start */
  runKey: number;
}

/** Deterministic pseudo-random 0..1 (particles must not jump between renders) */
const rand = (seed: number) => {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

/** The opening: a small spark — light particles flying up from the ground point */
function Spark({ color, runKey }: { color: string; runKey: number }) {
  return (
    <div className={styles.fxLayer} aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => {
        const dx = (rand(runKey * 31 + i) - 0.5) * 120;
        const dy = -60 - rand(runKey * 17 + i) * 140;
        const size = 4 + rand(i * 7 + 3) * 5;
        return (
          <motion.span
            key={i}
            className={styles.spark}
            style={{ width: size, height: size, background: i % 3 ? color : "#ffffff" }}
            initial={{ x: 0, y: 40, opacity: 0, scale: 0.4 }}
            animate={{ x: dx, y: dy, opacity: [0, 1, 0], scale: [0.4, 1, 0.6] }}
            transition={{ delay: 0.45 + i * 0.015, duration: 0.9, ease: "easeOut" }}
          />
        );
      })}
    </div>
  );
}

/** A new form: the old one breaks into particles that are pulled to the centre */
function Converge({ color, box, runKey }: { color: string; box: number; runKey: number }) {
  return (
    <div className={styles.fxLayer} aria-hidden="true">
      {Array.from({ length: 26 }, (_, i) => {
        const x = (rand(runKey * 13 + i) - 0.5) * box * 0.8;
        const y = (rand(runKey * 29 + i * 3) - 0.5) * box * 1.0;
        const size = 6 + rand(i * 11) * 8;
        return (
          <motion.span
            key={i}
            className={styles.shard}
            style={{
              borderLeftWidth: size / 2,
              borderRightWidth: size / 2,
              borderBottomWidth: size,
              borderBottomColor: i % 4 === 0 ? "#ffffff" : color,
            }}
            initial={{ x, y, opacity: 0, rotate: rand(i) * 180 }}
            animate={{
              x: [x, x * 1.2, 0],
              y: [y, y * 1.2, 0],
              opacity: [0, 1, 0],
              rotate: rand(i) * 180 + 240,
            }}
            transition={{ delay: 0.4, duration: 0.75, times: [0, 0.35, 1], ease: "easeIn" }}
          />
        );
      })}
    </div>
  );
}

/**
 * The character of one «Мой путь» frame with the frame's own entry animation (not the showcase hit):
 * - opening: dark → spark → the character grows out of it (scale 0.6 → 1, 0.9 s);
 * - new form: the old form flares (brightness 2), breaks into particles pulled to the centre, the new one assembles
 *   (0.85 → 1.05 → 1); a 0.25 ghost of the old form stays behind and slowly fades — «было → стало»;
 * - level: the character grows a little (+3 %);
 * - aspect: a wave of the aspect colour runs up the contour (the sigil is opened by the caller).
 */
export function EvolutionStage({
  avatarSize,
  params,
  prevParams,
  effects,
  color,
  reduce,
  runKey,
}: EvolutionStageProps): ReactNode {
  const box = { width: avatarSize, height: Math.round(avatarSize * 1.2) };
  const avatar = useMemo(
    () => <ModularAvatar params={params} size={avatarSize} />,
    [params, avatarSize],
  );
  const prevAvatar = useMemo(
    () => (prevParams ? <ModularAvatar params={prevParams} size={avatarSize} /> : null),
    [prevParams, avatarSize],
  );

  if (reduce) {
    return (
      <div className={styles.avatarBox} style={box} data-testid="evolution-avatar">
        {avatar}
      </div>
    );
  }

  const tier = effects.tier && prevAvatar !== null;
  const enter = effects.intro
    ? {
        initial: { opacity: 0, scale: 0.6 },
        animate: { opacity: 1, scale: 1 },
        transition: { delay: 0.6, duration: 0.9, ease: "easeOut" as const },
      }
    : tier
      ? {
          initial: { opacity: 0, scale: 0.85 },
          animate: { opacity: [0, 1, 1], scale: [0.85, 1.05, 1] },
          transition: { delay: 1.05, duration: 0.6, times: [0, 0.6, 1] },
        }
      : effects.level
        ? {
            // grows 3 % and settles back by the frame's end — the next frame starts at 1 without a jump
            initial: { scale: 1 },
            animate: { scale: [1, 1.03, 1.03, 1] },
            transition: { duration: 1.35, times: [0, 0.45, 0.8, 1], ease: "easeInOut" as const },
          }
        : {
            initial: false as const,
            animate: { opacity: 1, scale: 1 },
            transition: { duration: 0 },
          };

  return (
    <div className={styles.avatarBox} style={box} data-testid="evolution-avatar" key={runKey}>
      {tier && (
        <>
          {/* the ghost of the old form: 0.25, fades slowly */}
          <motion.div
            className={styles.layer}
            style={{ filter: "grayscale(1) brightness(1.6)" }}
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.25, 0.25, 0] }}
            transition={{ duration: 2.3, times: [0, 0.3, 0.6, 1], delay: 0.5 }}
            data-testid="evolution-ghost"
          >
            {prevAvatar}
          </motion.div>
          {/* the old form flares and breaks */}
          <motion.div
            className={styles.layer}
            initial={{ opacity: 1, filter: "brightness(1)" }}
            animate={{
              opacity: [1, 1, 0],
              filter: ["brightness(1)", "brightness(2)", "brightness(2)"],
            }}
            transition={{ duration: 0.6, times: [0, 0.65, 1] }}
          >
            {prevAvatar}
          </motion.div>
          <Converge color={color} box={avatarSize} runKey={runKey} />
        </>
      )}
      {effects.intro && <Spark color={color} runKey={runKey} />}
      <motion.div
        className={styles.layer}
        initial={enter.initial}
        animate={enter.animate}
        transition={enter.transition}
      >
        {avatar}
      </motion.div>
      {effects.aspect && (
        // the aspect wave: a glowing copy shown through a band that runs up from the feet
        <motion.div
          className={styles.layer}
          style={{
            filter: `brightness(1.5) drop-shadow(0 0 6px ${color}) drop-shadow(0 0 14px ${color})`,
          }}
          initial={{ clipPath: "inset(100% 0% -30% 0%)", opacity: 1 }}
          animate={{
            clipPath: ["inset(100% 0% -30% 0%)", "inset(-30% 0% 100% 0%)"],
            opacity: [1, 1, 0],
          }}
          transition={{ duration: 1.0, delay: tier ? 1.3 : 0.1, ease: "easeInOut" }}
          aria-hidden="true"
          data-testid="evolution-aspect-wave"
        >
          {avatar}
        </motion.div>
      )}
    </div>
  );
}
