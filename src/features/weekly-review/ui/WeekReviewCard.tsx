import { motion, useReducedMotion } from "framer-motion";
import { Flame, NotebookPen, Sparkles, Star, Target, Trophy } from "lucide-react";
import type { ReactNode } from "react";

import { isAttributeKey } from "@/entities/character/model/aspect";
import { getSkillColor } from "@/entities/character/model/skillPresentation";
import { Relic } from "@/entities/character/ui/Relic";
import { SkillIcon } from "@/entities/character/ui/SkillBadge";
import { DIVISIONS, pointsLabel, weekRangeLabel } from "@/entities/league";
import { countRu, DAYS, type PluralForms } from "@/shared/lib/plural";
import { Button } from "@/shared/ui/Button/ui/Button";

import {
  formatChange,
  formatHours,
  type WeekReview,
  type WeekSkillHours,
} from "../model/weekReviewTypes";
import styles from "./WeekReview.module.scss";

const REPORTS: PluralForms = ["отчёт", "отчёта", "отчётов"];

const bestDayFmt = new Intl.DateTimeFormat("ru-RU", {
  weekday: "long",
  day: "numeric",
  month: "short",
});

function bestDayLabel(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return Number.isNaN(d.getTime()) ? date : bestDayFmt.format(d);
}

const LEAGUE_RESULT: Record<string, string> = {
  promoted: "повышение",
  demoted: "понижение",
  stayed: "без изменений",
};

/**
 * «Твоя неделя»: hours and the change, hours by skill, plan %, the best day, reports, streak, XP, new relics and
 * skills, the league place. Calm: blocks fade in one after another, no hits. `variant="overlay"` — full screen with
 * «Продолжить»; `"page"` — inside the archive.
 */
export function WeekReviewCard({
  review,
  variant,
  onContinue,
}: {
  review: WeekReview;
  variant: "overlay" | "page";
  onContinue?: () => void;
}) {
  const reduce = useReducedMotion() ?? false;
  let step = 0;
  const appear = () => {
    const delay = reduce ? 0 : 0.12 + step++ * 0.09;
    return {
      initial: reduce ? false : ({ opacity: 0, y: 10 } as const),
      animate: { opacity: 1, y: 0 },
      transition: { duration: 0.35, delay, ease: "easeOut" as const },
    };
  };
  const change = formatChange(review.totalHours, review.prevTotalHours);
  const maxHours = Math.max(1, ...review.hoursBySkill.map((s) => Math.max(s.hours, s.prevHours)));

  const body = (
    <div className={styles.card} data-testid="week-review">
      <motion.header className={styles.head} {...appear()}>
        <p className={styles.kicker}>Твоя неделя</p>
        <p className={styles.range}>{weekRangeLabel(review.weekStart)}</p>
      </motion.header>

      <motion.div className={styles.hero} {...appear()}>
        <span className={styles.heroHours} data-testid="week-review-hours">
          {formatHours(review.totalHours)}
        </span>
        {change && (
          <span
            className={[
              styles.heroChange,
              change.startsWith("−")
                ? styles.down
                : change.startsWith("+") || change === "новое"
                  ? styles.up
                  : "",
            ].join(" ")}
            data-testid="week-review-change"
          >
            {change}
          </span>
        )}
      </motion.div>

      {review.hoursBySkill.length > 0 && (
        <motion.ul className={styles.bars} aria-label="Часы по навыкам" {...appear()}>
          {review.hoursBySkill.map((s) => (
            <SkillBar key={s.skillId} skill={s} max={maxHours} />
          ))}
        </motion.ul>
      )}

      <motion.div className={styles.stats} {...appear()}>
        <Stat
          icon={<Target size={18} aria-hidden="true" />}
          label="План"
          value={review.planCompletionPct === null ? "без плана" : `${review.planCompletionPct}%`}
          testId="week-review-plan"
        />
        <Stat
          icon={<NotebookPen size={18} aria-hidden="true" />}
          label="Отчёты"
          value={`${review.reportsCount} из 7`}
          hint={review.reportsCount > 0 ? countRu(review.reportsCount, REPORTS) : undefined}
          testId="week-review-reports"
        />
        <Stat
          icon={<Flame size={18} aria-hidden="true" />}
          label="Серия"
          value={review.streakEnd > 0 ? countRu(review.streakEnd, DAYS) : "—"}
          testId="week-review-streak"
        />
        <Stat
          icon={<Sparkles size={18} aria-hidden="true" />}
          label="Опыт, XP"
          value={`+${review.xpGained}`}
          testId="week-review-xp"
        />
      </motion.div>

      {review.bestDay && (
        <motion.p className={styles.line} data-testid="week-review-best" {...appear()}>
          <Star size={16} aria-hidden="true" className={styles.lineIcon} />
          Лучший день — {bestDayLabel(review.bestDay.date)}: {pointsLabel(review.bestDay.points)}
        </motion.p>
      )}

      {(review.newRelics.length > 0 || review.newSkills.length > 0) && (
        <motion.section className={styles.news} aria-label="Новое за неделю" {...appear()}>
          {review.newRelics.length > 0 && (
            <div className={styles.relics} data-testid="week-review-relics">
              {review.newRelics.map((r) => (
                <span key={`${r.skillId}-${r.tier}`} className={styles.relicItem}>
                  <Relic
                    tier={r.tier}
                    skillName={r.skillName}
                    primaryAttribute={r.primaryAttribute}
                    iconKey={r.icon}
                    size={44}
                  />
                  <span className={styles.relicName}>{r.skillName}</span>
                </span>
              ))}
            </div>
          )}
          {review.newSkills.length > 0 && (
            <p className={styles.newSkills} data-testid="week-review-skills">
              Новые навыки: {review.newSkills.map((s) => s.name).join(", ")}
            </p>
          )}
        </motion.section>
      )}

      {review.league && review.league.rank !== null && (
        <motion.p className={styles.line} data-testid="week-review-league" {...appear()}>
          <Trophy size={16} aria-hidden="true" className={styles.lineIcon} />
          Лига: {review.league.rank} место из {review.league.groupSize} ·{" "}
          {DIVISIONS[review.league.division].name}
          {review.league.result ? ` · ${LEAGUE_RESULT[review.league.result]}` : ""}
        </motion.p>
      )}

      {onContinue && (
        <motion.div className={styles.actions} {...appear()}>
          <Button autoFocus onClick={onContinue} data-testid="week-review-continue">
            Продолжить
          </Button>
        </motion.div>
      )}
    </div>
  );

  if (variant === "page") return body;
  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label="Твоя неделя"
      data-testid="week-review-overlay"
    >
      {body}
    </div>
  );
}

function SkillBar({ skill, max }: { skill: WeekSkillHours; max: number }) {
  const attr =
    skill.primaryAttribute && isAttributeKey(skill.primaryAttribute)
      ? skill.primaryAttribute
      : null;
  const color = getSkillColor(attr);
  const delta = skill.hours - skill.prevHours;
  const deltaText =
    skill.prevHours === 0
      ? "новое"
      : Math.abs(delta) < 0.05
        ? "="
        : `${delta > 0 ? "+" : "−"}${formatHours(Math.abs(delta))}`;
  return (
    <li className={styles.bar} data-testid="week-review-bar">
      <SkillIcon
        name={skill.name}
        primaryAttribute={attr}
        iconKey={skill.icon}
        form={100}
        size={30}
        iconSize={15}
      />
      <span className={styles.barBody}>
        <span className={styles.barTop}>
          <span className={styles.barName}>{skill.name}</span>
          <span className={styles.barHours}>
            {formatHours(skill.hours)}
            <span
              className={
                skill.prevHours === 0 || delta > 0.05
                  ? styles.up
                  : delta < -0.05
                    ? styles.down
                    : styles.muted
              }
            >
              {" "}
              {deltaText}
            </span>
          </span>
        </span>
        <span className={styles.track}>
          <span
            className={styles.fill}
            style={{ width: `${(skill.hours / max) * 100}%`, background: color }}
          />
          {skill.prevHours > 0 && (
            <span
              className={styles.prevMark}
              style={{ left: `${(skill.prevHours / max) * 100}%` }}
              title="Прошлая неделя"
            />
          )}
        </span>
      </span>
    </li>
  );
}

function Stat({
  icon,
  label,
  value,
  hint,
  testId,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  hint?: string | undefined;
  testId: string;
}) {
  return (
    <div className={styles.stat} data-testid={testId} title={hint}>
      <span className={styles.statIcon}>{icon}</span>
      <span className={styles.statValue}>{value}</span>
      <span className={styles.statLabel}>{label}</span>
    </div>
  );
}
