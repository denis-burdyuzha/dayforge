import { motion, useReducedMotion } from "framer-motion";
import { RotateCcw } from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { ATTRIBUTE_COLORS, getAspect } from "@/entities/character/model/aspect";
import { characterClasses } from "@/entities/character/model/classes";
import type { CharacterClassId } from "@/entities/character/model/types";
import { AttributeRuneRing } from "@/entities/character/ui/AttributeRuneRing";
import { loadAvatarAsset } from "@/entities/character/ui/ModularAvatar";
import { Relic } from "@/entities/character/ui/Relic";
import {
  type EvolutionFrame,
  type EvolutionSummary,
  frameAvatarParams,
  frameCaption,
  isTierChange,
  newRelicKeys,
  storyDurations,
} from "@/entities/evolution/model/evolution";
import { aspectBackground } from "@/shared/lib/aspectBackground";
import { countRu, FORMS, HOURS, RELICS } from "@/shared/lib/plural";
import { Button } from "@/shared/ui/Button/ui/Button";

import { useStoryTimeline } from "../model/storyTimeline";
import styles from "./EvolutionReplay.module.scss";
import { EvolutionStage } from "./EvolutionStage";

/** Waiting longer for the creature assets than this → play anyway (a frame may draw a moment late) */
const PRELOAD_TIMEOUT_MS = 4000;
/** Press longer than this = hold (pause), shorter = tap (left third — back, else — next) */
const HOLD_MS = 220;
const RUNE_STAGGER_MS = 120;

export interface EvolutionReplayProps {
  name: string;
  classId: CharacterClassId | null;
  /** ≥ 1 frame */
  frames: readonly EvolutionFrame[];
  summary: EvolutionSummary | null;
  /** «Твой путь только начинается» (own) / «Путь только начинается» (someone else's) */
  own: boolean;
  /** the «Поделиться» button of the final card (the page decides: link or showcase image) */
  share?: ReactNode;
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

/** The ring size: the scene takes up to 70 % of the screen height (desktop: at least 480 px) */
function useStageSize(): number {
  const calc = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const size = Math.min(w * 0.94, h * 0.7 - 110);
    return Math.round(w >= 900 ? Math.max(480, Math.min(size, h * 0.7)) : Math.max(220, size));
  };
  const [size, setSize] = useState(calc);
  useEffect(() => {
    const onResize = () => setSize(calc());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return size;
}

/**
 * The level number counts from the previous frame's value to this one (0.8 s); remounted per frame run (key), so the
 * start value is the initial state
 */
function CountUp({ from, to, reduce }: { from: number; to: number; reduce: boolean }) {
  const animate = !reduce && from !== to;
  const [value, setValue] = useState(animate ? from : to);
  useEffect(() => {
    if (!animate) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 800);
      setValue(Math.round(from + (to - from) * (1 - (1 - t) ** 2)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animate, from, to]);
  return <span data-testid="evolution-level-value">{animate ? value : to}</span>;
}

/** Story progress: one segment per frame, the current one fills over its duration (paused while held) */
function StoryBars({
  durations,
  index,
  run,
  held,
  ended,
  reduce,
}: {
  durations: readonly number[];
  index: number;
  run: number;
  held: boolean;
  ended: boolean;
  reduce: boolean;
}) {
  return (
    <div className={styles.bars} aria-hidden="true" data-testid="evolution-bars">
      {durations.map((ms, i) => {
        const state = ended || i < index ? "done" : i === index ? "current" : "todo";
        return (
          <span key={i} className={styles.bar}>
            <span
              key={state === "current" ? `run-${run}` : state}
              className={[
                styles.barFill,
                state === "done" || (state === "current" && reduce) ? styles.barDone : "",
                state === "current" && !reduce ? styles.barRunning : "",
              ].join(" ")}
              style={
                {
                  animationDuration: `${ms}ms`,
                  animationPlayState: held ? "paused" : "running",
                } as CSSProperties
              }
            />
          </span>
        );
      })}
    </div>
  );
}

/** The path: a glowing line with a point per event; the marker walks to the current one (0.6 s) */
function Trail({
  frames,
  index,
  color,
  onJump,
  reduce,
}: {
  frames: readonly EvolutionFrame[];
  index: number;
  color: string;
  onJump: (i: number) => void;
  reduce: boolean;
}) {
  const at = (i: number) => (frames.length <= 1 ? 50 : (i / (frames.length - 1)) * 100);
  const move = reduce ? "none" : "left 0.6s ease-in-out, width 0.6s ease-in-out";
  return (
    <div
      className={styles.trail}
      style={{ "--trail-color": color } as CSSProperties}
      data-testid="evolution-trail"
    >
      <span className={styles.trailLine} />
      <span className={styles.trailPassed} style={{ width: `${at(index)}%`, transition: move }} />
      {frames.map((f, i) => (
        <button
          key={`${f.day}-${i}`}
          type="button"
          className={[
            styles.trailDot,
            i <= index ? styles.trailDotPassed : "",
            isTierChange(f) ? styles.trailDotTier : "",
          ].join(" ")}
          style={{ left: `${at(i)}%` }}
          onClick={() => onJump(i)}
          aria-label={`День ${f.day}: ${f.caption}`}
          aria-current={i === index ? "step" : undefined}
          data-testid={`evolution-dot-${i}`}
        />
      ))}
      <span
        className={styles.trailMarker}
        style={{ left: `${at(index)}%`, transition: move }}
        data-testid="evolution-marker"
      />
    </div>
  );
}

/**
 * «Мой путь» like stories: progress segments on top, 1.4 s a frame (a new form 2.4 s), tap right — next, left —
 * back, hold — pause. The opening grows the character out of a spark; every event has its own animation (new form,
 * level counter, relic flying in, aspect wave, grown runes one by one); a path with a moving marker below; the final
 * card sums the path up. Reduced motion: frames switch without effects, bars and path without movement.
 */
export function EvolutionReplay({
  name,
  classId,
  frames,
  summary,
  own,
  share,
}: EvolutionReplayProps) {
  const reduce = useReducedMotion() ?? false;
  const params = useMemo(
    () => frames.map((f) => frameAvatarParams(name, classId, f)),
    [frames, name, classId],
  );
  const durations = useMemo(() => storyDurations(frames), [frames]);
  const ready = useAssetsReady(params);
  const story = useStoryTimeline(durations, ready);
  const ringSize = useStageSize();
  const single = frames.length <= 1;

  const index = Math.min(story.index, frames.length - 1);
  const frame = frames[index];
  const prev = index > 0 ? frames[index - 1] : undefined;
  const avatarParams = params[index];
  const classColor = characterClasses.find((c) => c.id === classId)?.accentColor ?? "#ffffff";
  const aspect = avatarParams ? getAspect(avatarParams.attributeValues) : null;
  const aspectColor = aspect ? ATTRIBUTE_COLORS[aspect] : null;
  const effectColor = aspectColor ?? classColor;

  const kinds = new Set(frame?.events.map((e) => e.kind) ?? []);
  const tier = Boolean(prev && frame && isTierChange(frame));
  const effects = {
    intro: index === 0,
    tier,
    level: Boolean(prev && frame && frame.level > prev.level),
    aspect: kinds.has("aspect") && frame?.aspect !== null,
  };
  const fresh = frame ? newRelicKeys(prev, frame) : new Set<string>();

  // the sigil opens behind the character on an aspect frame (after the wave starts)
  // (`sigilRun` — the frame run in which it has opened; other frames show it as is)
  const [sigilRun, setSigilRun] = useState(-1);
  const sigilShown = !effects.aspect || reduce || sigilRun === story.run;
  useEffect(() => {
    if (!effects.aspect || reduce) return;
    const run = story.run;
    const t = window.setTimeout(() => setSigilRun(run), tier ? 1700 : 500);
    return () => window.clearTimeout(t);
  }, [story.run, effects.aspect, reduce, tier]);

  // press: short — tap (prev / next), long — hold (pause until release)
  const press = useRef<{ timer: number; held: boolean } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (story.ended) return;
    const entry = { timer: 0, held: false };
    entry.timer = window.setTimeout(() => {
      entry.held = true;
      story.hold(true);
    }, HOLD_MS);
    press.current = entry;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const entry = press.current;
    press.current = null;
    if (!entry) return;
    window.clearTimeout(entry.timer);
    if (entry.held) {
      story.hold(false);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX - r.left < r.width / 3) story.prev();
    else story.next();
  };
  const onPointerCancel = () => {
    const entry = press.current;
    press.current = null;
    if (entry) window.clearTimeout(entry.timer);
    if (entry?.held) story.hold(false);
  };

  if (!frame || !avatarParams) return null;
  const avatarSize = Math.round(ringSize * 0.56);
  const caption = single
    ? own
      ? "Твой путь только начинается"
      : "Путь только начинается"
    : frameCaption(classId, frame);
  const secondary = frame.events
    .slice(1)
    .map((e) => e.text)
    .filter((t) => t && t !== frame.caption)
    .join(" · ");
  // the opening: «День 1» first, the caption after the character has grown
  const introDelay = effects.intro && !reduce;

  return (
    <div
      className={styles.root}
      style={aspectBackground(aspectColor)}
      data-testid="evolution-replay"
    >
      {introDelay && (
        <motion.div
          key={`dark-${story.run}`}
          className={styles.dark}
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ delay: 0.5, duration: 0.9 }}
          aria-hidden="true"
        />
      )}
      {!single && (
        <StoryBars
          durations={durations}
          index={index}
          run={story.run}
          held={story.held}
          ended={story.ended}
          reduce={reduce}
        />
      )}
      <div className={styles.head}>
        <p className={styles.kicker}>{own ? "Мой путь" : "Путь"}</p>
        <h1 className={styles.name}>{name}</h1>
      </div>

      <div
        className={styles.tapArea}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onContextMenu={(e) => e.preventDefault()}
        data-testid="evolution-tap"
        data-held={story.held ? "true" : undefined}
      >
        <div className={styles.stage} style={{ height: ringSize }} data-testid="evolution-stage">
          {!ready ? (
            <span className={styles.coldPulse} aria-label="Загрузка" />
          ) : (
            <AttributeRuneRing
              attributes={avatarParams.attributeValues}
              size={ringSize}
              showAspectSigil
              sigilVisible={sigilShown}
              still={reduce}
              flashStaggerMs={reduce ? 0 : RUNE_STAGGER_MS}
            >
              <EvolutionStage
                avatarSize={avatarSize}
                params={avatarParams}
                prevParams={tier ? (params[index - 1] ?? null) : null}
                effects={effects}
                color={effectColor}
                reduce={reduce}
                runKey={story.run}
              />
            </AttributeRuneRing>
          )}
        </div>

        <div className={styles.relics} data-testid="evolution-relics">
          {frame.relics.map((r) => {
            const key = `${r.skillName}:${r.tier}`;
            const flies = fresh.has(key) && !reduce && ready;
            return (
              <motion.span
                key={`${key}-${flies ? story.run : "stay"}`}
                className={[styles.relicSlot, flies ? styles.relicGlint : ""].join(" ")}
                initial={flies ? { x: -80, y: -240, rotate: -40, opacity: 0 } : false}
                animate={{ x: 0, y: 0, rotate: 0, opacity: 1 }}
                transition={
                  flies
                    ? { duration: 0.75, ease: [0.3, 0.7, 0.4, 1], delay: 0.15 }
                    : { duration: 0 }
                }
                data-testid={flies ? "evolution-relic-new" : undefined}
              >
                <Relic
                  tier={r.tier}
                  skillName={r.skillName}
                  primaryAttribute={r.primaryAttribute}
                  iconKey={r.icon}
                  size={30}
                />
              </motion.span>
            );
          })}
        </div>

        {/* the final card sums the path up in place of the last frame's caption (fits a 800px-high desktop) */}
        {!(story.ended && !single) && (
          <div className={styles.caption} aria-live="polite">
            <motion.p
              key={`day-${story.run}`}
              className={styles.day}
              initial={introDelay ? { opacity: 0, y: 8 } : false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: introDelay ? 0.1 : 0, duration: 0.35 }}
              data-testid="evolution-day"
            >
              День {frame.day}
            </motion.p>
            <motion.p
              key={`cap-${story.run}`}
              className={styles.event}
              initial={reduce ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: introDelay ? 1.5 : 0, duration: 0.25 }}
              data-testid="evolution-caption"
            >
              {caption}
            </motion.p>
            {secondary && !single && <p className={styles.secondary}>{secondary}</p>}
            <p className={styles.level}>
              <CountUp
                key={story.run}
                from={prev?.level ?? frame.level}
                to={frame.level}
                reduce={reduce}
              />{" "}
              уровень
            </p>
          </div>
        )}
      </div>

      {story.ended ? (
        <motion.div
          className={styles.finalCard}
          initial={reduce ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          data-testid="evolution-final"
        >
          <p className={styles.finalTitle}>
            {single ? caption : `День 1 → День ${frames[frames.length - 1]?.day ?? frame.day}`}
          </p>
          {summary && (
            <p className={styles.finalStats} data-testid="evolution-final-stats">
              {countRu(summary.forms, FORMS)} · {countRu(summary.relics, RELICS)} ·{" "}
              {countRu(summary.hours, HOURS)} · уровень {summary.level}
            </p>
          )}
          <div className={styles.finalActions}>
            <Button
              variant="secondary"
              onClick={story.restart}
              className={styles.again}
              data-testid="evolution-replay-again"
            >
              <RotateCcw size={16} aria-hidden="true" />
              Повторить
            </Button>
            {share}
          </div>
        </motion.div>
      ) : (
        !single && (
          <Trail
            frames={frames}
            index={index}
            color={classColor}
            onJump={story.jump}
            reduce={reduce}
          />
        )
      )}
    </div>
  );
}
