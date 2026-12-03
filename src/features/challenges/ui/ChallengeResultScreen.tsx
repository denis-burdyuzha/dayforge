import { motion, useReducedMotion } from "framer-motion";
import { Handshake, Swords } from "lucide-react";
import { useEffect, useRef } from "react";

import {
  type Alliance,
  type Challenge,
  type ChallengePlayer,
  conditionText,
  formatHours,
  formatScore,
} from "@/entities/challenge";
import { Button } from "@/shared/ui/Button/ui/Button";
import {
  type ImpactHandle,
  ImpactLayer,
  impactVibrate,
  shakeElement,
  SLAM_IN,
  SLAM_IN_TRANSITION,
} from "@/shared/ui/impact";

import { memberColors } from "../model/playerColors";
import type { ChallengeResultItem } from "../model/useUnseenChallengeResult";
import { PlayerAvatar } from "./ChallengeParts";
import styles from "./Challenges.module.scss";

const SEAL_HIT_MS = 700;
const DUEL_COLOR = "#f5c542";
const ALLIANCE_COLOR = "#5eead4";

/**
 * The result of a challenge / an alliance, once: a win and an alliance success — the seal slams in with a hit; a draw,
 * a loss, a failure — calm. A challenge always offers «Реванш».
 */
export function ChallengeResultScreen({
  item,
  me,
  onContinue,
  onRematch,
  busy = false,
}: {
  item: ChallengeResultItem;
  me: ChallengePlayer | null;
  onContinue: () => void;
  onRematch?: () => void;
  busy?: boolean;
}) {
  const reduce = useReducedMotion() ?? false;
  const impact = useRef<ImpactHandle>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const sealRef = useRef<HTMLDivElement>(null);
  const won =
    item.kind === "challenge"
      ? item.challenge.result === "win"
      : item.alliance.status === "succeeded";
  const color = item.kind === "challenge" ? DUEL_COLOR : ALLIANCE_COLOR;

  useEffect(() => {
    if (reduce || !won) return;
    const t = window.setTimeout(() => {
      const r = sealRef.current?.getBoundingClientRect();
      if (!r) return;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      impact.current?.flash(color, 0.4);
      impact.current?.shockwave(x, y, color, 220);
      impact.current?.burst(x, y, { count: 28, colors: [color, "#ffffff"] });
      shakeElement(contentRef.current, 8);
      impactVibrate();
    }, SEAL_HIT_MS);
    return () => window.clearTimeout(t);
  }, [reduce, won, color]);

  const soft = (delay: number) => ({
    initial: reduce ? false : ({ opacity: 0, y: 8 } as const),
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.4, delay: reduce ? 0 : delay },
  });
  const slam = reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.3 } }
    : {
        initial: { scale: 2.4, opacity: 0 },
        animate: SLAM_IN,
        transition: { ...SLAM_IN_TRANSITION, delay: Math.max(0, SEAL_HIT_MS - 250) / 1000 },
      };
  const afterSeal = won ? (reduce ? 0 : SEAL_HIT_MS / 1000 + 0.3) : 0.5;

  return (
    <div
      className={styles.resultOverlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="challenge-result-title"
      data-testid="challenge-result"
      data-kind={item.kind}
      data-won={won}
    >
      <div ref={contentRef} className={styles.resultContent}>
        {item.kind === "challenge" ? (
          <ChallengeBody c={item.challenge} me={me} soft={soft} />
        ) : (
          <AllianceBody a={item.alliance} soft={soft} />
        )}

        {won && (
          <motion.div
            ref={sealRef}
            className={styles.seal}
            style={{ color }}
            data-testid="challenge-result-seal"
            {...slam}
          >
            {item.kind === "challenge" ? (
              <Swords size={22} aria-hidden="true" />
            ) : (
              <Handshake size={22} aria-hidden="true" />
            )}
            <span>{item.kind === "challenge" ? "Печать вызова" : "Печать союза"}</span>
          </motion.div>
        )}

        {item.kind === "alliance" && (
          <AllianceMembers a={item.alliance} soft={soft} delay={afterSeal} />
        )}

        <motion.div className={styles.resultButtons} {...soft(afterSeal)}>
          {item.kind === "challenge" && onRematch && (
            <Button onClick={onRematch} disabled={busy} data-testid="challenge-result-rematch">
              Реванш
            </Button>
          )}
          <Button
            variant={item.kind === "challenge" && onRematch ? "secondary" : "primary"}
            autoFocus
            onClick={onContinue}
            disabled={busy}
            data-testid="challenge-result-continue"
          >
            Продолжить
          </Button>
        </motion.div>
      </div>
      <ImpactLayer ref={impact} />
    </div>
  );
}

type Soft = (delay: number) => object;

function ChallengeBody({ c, me, soft }: { c: Challenge; me: ChallengePlayer | null; soft: Soft }) {
  const opponentName = c.opponent?.name ?? "Соперник";
  return (
    <>
      <motion.p id="challenge-result-title" className={styles.resultLabel} {...soft(0)}>
        Вызов завершён
      </motion.p>
      <motion.div className={styles.resultPair} {...soft(0.1)}>
        <PlayerAvatar player={me} size={72} />
        <p className={styles.resultScore} data-testid="challenge-result-score">
          {formatScore(c.metric, c.myScore)} : {formatScore(c.metric, c.theirScore)}
        </p>
        <PlayerAvatar player={c.opponent} size={72} mirrored />
      </motion.div>
      <motion.p
        className={[styles.resultVerdict, c.result === "loss" ? styles.resultSoft : ""].join(" ")}
        data-testid="challenge-result-verdict"
        {...soft(0.3)}
      >
        {c.result === "win"
          ? "Победа! Ты был сильнее"
          : c.result === "draw"
            ? "Ничья! Силы равны"
            : `${opponentName} был сильнее на этот раз`}
      </motion.p>
      <motion.p className={styles.resultSoft} {...soft(0.4)}>
        {conditionText(c.metric, c.skill, c.durationDays)}
      </motion.p>
    </>
  );
}

function AllianceBody({ a, soft }: { a: Alliance; soft: Soft }) {
  const ok = a.status === "succeeded";
  return (
    <>
      <motion.p id="challenge-result-title" className={styles.resultLabel} {...soft(0)}>
        {a.title}
      </motion.p>
      <motion.p className={styles.resultScore} data-testid="challenge-result-score" {...soft(0.1)}>
        {formatHours(a.total)} из {formatHours(a.targetHours)} ч
      </motion.p>
      <motion.p
        className={[styles.resultVerdict, ok ? "" : styles.resultSoft].join(" ")}
        data-testid="challenge-result-verdict"
        {...soft(0.3)}
      >
        {ok
          ? "Цель союза достигнута!"
          : `Не дотянули ${formatHours(Math.max(0, a.targetHours - a.total))} ч — в следующий раз получится`}
      </motion.p>
    </>
  );
}

function AllianceMembers({ a, soft, delay }: { a: Alliance; soft: Soft; delay: number }) {
  const joined = a.members.filter((m) => m.status === "joined");
  const colors = memberColors(joined);
  return (
    <motion.ul
      className={styles.resultMembers}
      data-testid="challenge-result-members"
      {...soft(delay)}
    >
      {joined.map((m, i) => (
        <li key={m.userId} className={styles.memberRow}>
          <span className={styles.memberDot} style={{ background: colors[i] }} />
          <PlayerAvatar player={m} size={32} />
          <span>{m.isMe ? `${m.name} (ты)` : m.name}</span>
          <span className={styles.memberHours} style={{ color: "#ffffff" }}>
            {formatHours(m.contribution)} ч
          </span>
        </li>
      ))}
    </motion.ul>
  );
}
