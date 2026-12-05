import { Link } from "react-router-dom";

import {
  type Alliance,
  allianceGoalText,
  type Challenge,
  type ChallengePlayer,
  conditionText,
  daysLeft,
  daysLeftLabel,
  formatHours,
  formatScore,
  isAllianceInvite,
  playerAvatarParams,
} from "@/entities/challenge";
import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";

import { memberColors } from "../model/playerColors";
import styles from "./Challenges.module.scss";

/** A mini avatar of a player (aspect colour from the attributes); `mirrored` — faces left */
export function PlayerAvatar({
  player,
  size,
  mirrored = false,
}: {
  player: ChallengePlayer | null;
  size: number;
  mirrored?: boolean;
}) {
  if (!player) {
    return (
      <div className={styles.avatarEmpty} style={{ width: size, height: size }} aria-hidden="true">
        ?
      </div>
    );
  }
  return (
    <div
      className={styles.avatar}
      style={{ width: size, height: size, transform: mirrored ? "scaleX(-1)" : undefined }}
      aria-hidden="true"
    >
      <ModularAvatar params={playerAvatarParams(player)} size={size} />
    </div>
  );
}

function challengeStatusLine(c: Challenge, today: string): string {
  if (c.status === "pending") {
    if (c.role === "opponent") return "Ждёт твоего ответа";
    return c.opponent ? "Ждём ответа соперника" : "Ссылка ждёт соперника";
  }
  if (c.status === "active") {
    if (c.startDate && c.startDate > today) return "Начинается завтра";
    return daysLeftLabel(daysLeft(c.endDate, today));
  }
  if (c.status === "finished") {
    if (c.result === "win") return "Победа";
    if (c.result === "draw") return "Ничья";
    return "Поражение";
  }
  if (c.status === "declined") return "Отклонён";
  if (c.status === "expired") return "Истёк";
  return "Отменён";
}

/** A challenge in a list: me vs the opponent, the score, the conditions, the status */
export function ChallengeCard({
  challenge: c,
  me,
  today,
  actions,
}: {
  challenge: Challenge;
  me: ChallengePlayer | null;
  today: string;
  actions?: React.ReactNode;
}) {
  const showScore = c.status === "active" || c.status === "finished";
  return (
    <li className={styles.card} data-testid="challenge-card" data-status={c.status}>
      <Link to={`/app/challenges/${c.id}`} className={styles.cardLink}>
        <div className={styles.versus}>
          <PlayerAvatar player={me} size={44} />
          <span className={styles.vs}>
            {showScore ? (
              <>
                <b>{formatScore(c.metric, c.myScore)}</b>
                <span className={styles.vsColon}>:</span>
                <b>{formatScore(c.metric, c.theirScore)}</b>
              </>
            ) : (
              "VS"
            )}
          </span>
          <PlayerAvatar player={c.opponent} size={44} mirrored />
        </div>
        <div className={styles.cardBody}>
          <p className={styles.cardTitle}>{c.opponent ? c.opponent.name : "По ссылке"}</p>
          <p className={styles.cardMeta}>{conditionText(c.metric, c.skill, c.durationDays)}</p>
          <p
            className={[
              styles.cardStatus,
              c.result === "win" ? styles.win : c.result === "loss" ? styles.muted : "",
            ].join(" ")}
          >
            {challengeStatusLine(c, today)}
          </p>
        </div>
      </Link>
      {actions && <div className={styles.cardActions}>{actions}</div>}
    </li>
  );
}

function allianceStatusLine(a: Alliance, today: string): string {
  if (a.status === "forming") {
    return a.myStatus === "invited" ? "Тебя зовут в союз" : "Ждём, кто присоединится";
  }
  if (a.status === "active") {
    if (isAllianceInvite(a)) return `Союз идёт — можно вступить (${a.joinDaysLeft} дн.)`;
    if (a.startDate && a.startDate > today) return "Начинается завтра";
    return daysLeftLabel(daysLeft(a.endDate, today));
  }
  if (a.status === "succeeded") return "Цель достигнута";
  if (a.status === "failed") return "Не дотянули";
  return "Распался";
}

/** The common progress bar: a coloured segment per member */
export function AllianceBar({ alliance, tall = false }: { alliance: Alliance; tall?: boolean }) {
  const joined = alliance.members.filter((m) => m.status === "joined");
  const colors = memberColors(joined);
  const max = Math.max(alliance.targetHours, alliance.total, 0.0001);
  return (
    <div
      className={[styles.bar, tall ? styles.barTall : ""].join(" ")}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={alliance.targetHours}
      aria-valuenow={Math.round(alliance.total * 10) / 10}
      aria-label={`${formatHours(alliance.total)} из ${formatHours(alliance.targetHours)} ч`}
    >
      {joined.map((m, i) =>
        m.contribution > 0 ? (
          <span
            key={m.userId}
            className={styles.barSegment}
            style={{ width: `${(m.contribution / max) * 100}%`, background: colors[i] }}
          />
        ) : null,
      )}
    </div>
  );
}

export function AllianceCard({
  alliance: a,
  today,
  actions,
}: {
  alliance: Alliance;
  today: string;
  actions?: React.ReactNode;
}) {
  const joined = a.members.filter((m) => m.status === "joined");
  return (
    <li className={styles.card} data-testid="alliance-card" data-status={a.status}>
      <Link to={`/app/alliances/${a.id}`} className={styles.cardLink}>
        <div className={styles.allianceAvatars}>
          {joined.slice(0, 5).map((m) => (
            <PlayerAvatar key={m.userId} player={m} size={34} />
          ))}
        </div>
        <div className={styles.cardBody}>
          <p className={styles.cardTitle}>{a.title}</p>
          <p className={styles.cardMeta}>
            {formatHours(a.total)} из {formatHours(a.targetHours)} ч · {allianceGoalText(a)}
          </p>
          {a.status !== "forming" && <AllianceBar alliance={a} />}
          <p
            className={[
              styles.cardStatus,
              a.status === "succeeded" ? styles.win : a.status === "failed" ? styles.muted : "",
            ].join(" ")}
          >
            {allianceStatusLine(a, today)}
          </p>
        </div>
      </Link>
      {actions && <div className={styles.cardActions}>{actions}</div>}
    </li>
  );
}
