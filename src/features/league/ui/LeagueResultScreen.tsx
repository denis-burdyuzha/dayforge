import { motion, useReducedMotion } from "framer-motion";
import { Trophy } from "lucide-react";
import { useEffect, useRef } from "react";

import {
  DIVISION_ACCUSATIVE,
  DivisionBadge,
  DIVISIONS,
  type LeagueResult,
  pointsLabel,
  romanPlace,
} from "@/entities/league";
import { Button } from "@/shared/ui/Button/ui/Button";
import {
  type ImpactHandle,
  ImpactLayer,
  impactVibrate,
  shakeElement,
  SLAM_IN,
  SLAM_IN_TRANSITION,
} from "@/shared/ui/impact";

import styles from "./LeagueResult.module.scss";

const PLACE_COLORS = { 1: "#f5c542", 2: "#c7ced8", 3: "#b08d57" } as const;
/** the moments of the hits: the new division badge, then the winner's mark */
const DIVISION_HIT_MS = 650;
const AWARD_HIT_MS = 1350;

/**
 * «Неделя завершена»: place, points; promotion — the new division badge slams in with a hit; demotion — calm, no hit;
 * the winner's mark of places 1–3 — its own hit. «Продолжить» → onContinue.
 */
export function LeagueResultScreen({
  result,
  aspectColor,
  onContinue,
  busy = false,
}: {
  result: LeagueResult;
  aspectColor: string | null;
  onContinue: () => void;
  busy?: boolean;
}) {
  const reduce = useReducedMotion() ?? false;
  const impact = useRef<ImpactHandle>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const awardRef = useRef<HTMLDivElement>(null);
  const promoted = result.result === "promoted";
  const demoted = result.result === "demoted";
  const division = DIVISIONS[result.newDivision];
  const divisionColor = division.color ?? aspectColor ?? "#b18cff";
  const awardColor = result.awardPlace ? PLACE_COLORS[result.awardPlace] : null;
  const awardDelay = promoted ? AWARD_HIT_MS : DIVISION_HIT_MS;

  useEffect(() => {
    if (reduce) return;
    const hit = (el: HTMLElement | null, color: string, strength: number) => {
      const r = el?.getBoundingClientRect();
      if (!r) return;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      impact.current?.flash(color, 0.4 * strength);
      impact.current?.shockwave(x, y, color, 220 * strength);
      impact.current?.burst(x, y, { count: Math.round(28 * strength), colors: [color, "#ffffff"] });
      shakeElement(contentRef.current, 8 * strength);
      impactVibrate();
    };
    const timers: number[] = [];
    if (promoted) {
      timers.push(
        window.setTimeout(() => hit(badgeRef.current, divisionColor, 1), DIVISION_HIT_MS),
      );
    }
    if (awardColor) {
      timers.push(window.setTimeout(() => hit(awardRef.current, awardColor, 0.9), awardDelay));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [reduce, promoted, divisionColor, awardColor, awardDelay]);

  const slam = (delayMs: number) =>
    reduce
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.3 } }
      : {
          // the slam lands at ~55 % of 0.45 s — start so that it lands on the hit
          initial: { scale: 2.4, opacity: 0 },
          animate: SLAM_IN,
          transition: { ...SLAM_IN_TRANSITION, delay: Math.max(0, delayMs - 250) / 1000 },
        };

  const soft = (delay: number) => ({
    initial: reduce ? false : ({ opacity: 0, y: 8 } as const),
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.4, delay: reduce ? 0 : delay },
  });

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="league-result-title"
      data-testid="league-result"
      data-result={result.result}
    >
      <div ref={contentRef} className={styles.content}>
        <motion.p id="league-result-title" className={styles.label} {...soft(0)}>
          Неделя завершена
        </motion.p>
        <motion.p className={styles.place} data-testid="league-result-place" {...soft(0.15)}>
          {result.rank} место из {result.groupSize} · {pointsLabel(result.points)}
        </motion.p>

        <motion.div
          ref={badgeRef}
          className={styles.badge}
          {...(promoted ? slam(DIVISION_HIT_MS) : soft(0.3))}
        >
          <DivisionBadge division={result.newDivision} aspectColor={aspectColor} size={112} />
        </motion.div>

        <motion.p
          className={[styles.verdict, demoted ? styles.verdictSoft : ""].join(" ")}
          data-testid="league-result-verdict"
          {...soft(promoted ? (reduce ? 0 : 0.85) : 0.45)}
        >
          {promoted
            ? `Ты поднимаешься в ${DIVISION_ACCUSATIVE[result.newDivision]}!`
            : demoted
              ? `Ты в дивизионе «${division.name}». Новая неделя — новый шанс`
              : `Ты остаёшься в дивизионе «${division.name}»`}
        </motion.p>

        {result.awardPlace && awardColor && (
          <motion.div
            ref={awardRef}
            className={styles.award}
            style={{ color: awardColor }}
            data-testid="league-result-award"
            {...slam(awardDelay)}
          >
            <Trophy size={28} aria-hidden="true" />
            <span>Победитель недели · {romanPlace(result.awardPlace)}</span>
          </motion.div>
        )}

        <motion.div
          {...soft(reduce ? 0 : (awardColor ? awardDelay : DIVISION_HIT_MS) / 1000 + 0.3)}
        >
          <Button
            autoFocus
            onClick={onContinue}
            disabled={busy}
            data-testid="league-result-continue"
          >
            Продолжить
          </Button>
        </motion.div>
      </div>
      <ImpactLayer ref={impact} />
    </div>
  );
}
