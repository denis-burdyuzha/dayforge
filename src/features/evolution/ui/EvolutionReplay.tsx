import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { ATTRIBUTE_COLORS, getAspect } from "@/entities/character/model/aspect";
import type { CharacterClassId } from "@/entities/character/model/types";
import { AttributeRuneRing } from "@/entities/character/ui/AttributeRuneRing";
import { loadAvatarAsset, ModularAvatar } from "@/entities/character/ui/ModularAvatar";
import { Relic } from "@/entities/character/ui/Relic";
import {
  type EvolutionFrame,
  frameAvatarParams,
  frameDurationMs,
  isTierChange,
} from "@/entities/evolution/model/evolution";
import { aspectBackground } from "@/shared/lib/aspectBackground";
import { Button } from "@/shared/ui/Button/ui/Button";
import { type ImpactHandle, ImpactLayer, impactVibrate, shakeElement } from "@/shared/ui/impact";

import { useReplay } from "../model/useReplay";
import styles from "./EvolutionReplay.module.scss";

/** Waiting longer for the creature assets than this → play anyway (a frame may draw a moment late) */
const PRELOAD_TIMEOUT_MS = 4000;
const FADE_S = 0.6;

export interface EvolutionReplayProps {
  name: string;
  classId: CharacterClassId | null;
  /** ≥ 1 frame; one frame → «… только начинается» without the timeline */
  frames: readonly EvolutionFrame[];
  /** «Твой путь только начинается» (own) / «Путь только начинается» (someone else's) */
  own: boolean;
}

/** Loads the creature of every tier in the replay before it starts (else a tier frame lands on an empty canvas) */
function useAssetsReady(params: readonly ReturnType<typeof frameAvatarParams>[]): boolean {
  const key = params
    .map((p) => `${p.evolution.classArchetype ?? ""}:${p.evolution.level ?? 1}`)
    .join("|");
  const [readyKey, setReadyKey] = useState("");
  useEffect(() => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        setReadyKey(key);
      }
    };
    const timer = window.setTimeout(finish, PRELOAD_TIMEOUT_MS);
    const loads = params.flatMap((p) =>
      p.evolution.classArchetype
        ? [loadAvatarAsset(p.evolution.classArchetype, p.evolution.level ?? 1)]
        : [],
    );
    void Promise.allSettled(loads).then(finish);
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
    // params follow key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return readyKey === key;
}

/**
 * «Мой путь»: the key frames of the character's path, autoplay 10–15 s. Each frame — the avatar with its rune ring
 * and sigil, «День N» and the event caption. A tier change: flash + impact; other frames: a 0.6 s fade.
 * Timeline dots jump to a frame; «Повторить» replays. Reduced motion: frames switch without effects.
 */
export function EvolutionReplay({ name, classId, frames, own }: EvolutionReplayProps) {
  const reduce = useReducedMotion() ?? false;
  const params = useMemo(
    () => frames.map((f) => frameAvatarParams(name, classId, f)),
    [frames, name, classId],
  );
  const ready = useAssetsReady(params);
  const single = frames.length <= 1;
  const replay = useReplay(frames.length, frameDurationMs(frames.length), ready);
  const frame = frames[replay.index] ?? frames[0];
  const avatarParams = params[replay.index] ?? params[0];
  const impact = useRef<ImpactHandle>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const ringSize = Math.min(320, Math.round(window.innerWidth * 0.82));

  const aspect = avatarParams ? getAspect(avatarParams.attributeValues) : null;
  const aspectColor = aspect ? ATTRIBUTE_COLORS[aspect] : null;
  const tierHit = Boolean(frame && replay.index > 0 && isTierChange(frame));

  // a new form: flash + shockwave + particles from the character + shake + vibration
  useEffect(() => {
    if (!tierHit || reduce || !ready) return;
    const timer = window.setTimeout(() => {
      const r = stageRef.current?.getBoundingClientRect();
      if (!r) return;
      const color = aspectColor ?? "#ffffff";
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      impact.current?.flash(color, 0.6);
      impact.current?.shockwave(x, y, color, 260);
      impact.current?.burst(x, y, { count: 28, colors: [color, "#ffffff", color] });
      shakeElement(stageRef.current, 7);
      impactVibrate();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [replay.index, tierHit, reduce, ready, aspectColor]);

  if (!frame || !avatarParams) return null;

  const fade = reduce ? { duration: 0 } : { duration: FADE_S, ease: "easeInOut" as const };
  const enter = reduce ? { opacity: 1 } : tierHit ? { opacity: 0, scale: 1.25 } : { opacity: 0 };
  const enterTransition = reduce
    ? { duration: 0 }
    : tierHit
      ? { duration: 0.35, ease: "easeOut" as const }
      : fade;

  return (
    <div
      className={styles.root}
      style={aspectBackground(aspectColor)}
      data-testid="evolution-replay"
    >
      <div className={styles.head}>
        <p className={styles.kicker}>{own ? "Мой путь" : "Путь"}</p>
        <h1 className={styles.name}>{name}</h1>
      </div>

      <div
        ref={stageRef}
        className={styles.stage}
        style={{ width: ringSize, height: ringSize }}
        data-testid="evolution-stage"
      >
        {!ready ? (
          <span className={styles.coldPulse} aria-label="Загрузка" />
        ) : (
          <AnimatePresence initial={false}>
            <motion.div
              key={replay.index}
              className={styles.frame}
              initial={enter}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, transition: fade }}
              transition={enterTransition}
              data-testid="evolution-frame"
              data-frame-index={replay.index}
            >
              <AttributeRuneRing
                attributes={avatarParams.attributeValues}
                size={ringSize}
                showAspectSigil
                still={reduce}
              >
                <ModularAvatar params={avatarParams} size={Math.round(ringSize * 0.56)} />
              </AttributeRuneRing>
            </motion.div>
          </AnimatePresence>
        )}
      </div>

      <div className={styles.caption} aria-live="polite">
        {single ? (
          <>
            <p className={styles.day} data-testid="evolution-day">
              День {frame.day}
            </p>
            <p className={styles.event} data-testid="evolution-caption">
              {own ? "Твой путь только начинается" : "Путь только начинается"}
            </p>
          </>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={replay.index}
              initial={{ opacity: reduce ? 1 : 0, y: reduce ? 0 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: reduce ? 1 : 0 }}
              transition={reduce ? { duration: 0 } : { duration: 0.25 }}
            >
              <p className={styles.day} data-testid="evolution-day">
                День {frame.day}
              </p>
              <p className={styles.event} data-testid="evolution-caption">
                {frame.caption}
              </p>
              <p className={styles.level}>{frame.level} уровень</p>
            </motion.div>
          </AnimatePresence>
        )}
        {frame.relics.length > 0 && (
          <div className={styles.relics}>
            {frame.relics.map((r) => (
              <Relic
                key={r.skillId}
                tier={r.tier}
                skillName={r.skillName}
                primaryAttribute={r.primaryAttribute}
                iconKey={r.icon}
                size={28}
              />
            ))}
          </div>
        )}
      </div>

      {!single && (
        <div className={styles.controls}>
          <div className={styles.dots} role="group" aria-label="Кадры пути">
            {frames.map((f, i) => (
              <button
                // frames are positional: the same day can't repeat
                key={`${f.day}-${i}`}
                type="button"
                className={[
                  styles.dot,
                  i === replay.index ? styles.dotActive : "",
                  i < replay.index ? styles.dotPast : "",
                  isTierChange(f) ? styles.dotTier : "",
                ].join(" ")}
                onClick={() => replay.jump(i)}
                aria-label={`День ${f.day}: ${f.caption}`}
                aria-current={i === replay.index ? "step" : undefined}
                data-testid={`evolution-dot-${i}`}
              />
            ))}
          </div>
          <Button
            variant="secondary"
            onClick={replay.restart}
            className={styles.again}
            data-testid="evolution-replay-again"
          >
            <RotateCcw size={16} aria-hidden="true" />
            Повторить
          </Button>
        </div>
      )}
      <ImpactLayer ref={impact} />
    </div>
  );
}
