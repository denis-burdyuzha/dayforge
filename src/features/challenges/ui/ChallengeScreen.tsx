import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { useAppState } from "@/entities/auth/model/useAppState";
import {
  type Challenge,
  challengeKeys,
  challengeRepository,
  conditionText,
  daysLeft,
  daysLeftLabel,
  formatScore,
  METRIC_HINTS,
  useMyChallenges,
} from "@/entities/challenge";
import { characterClasses } from "@/entities/character/model/classes";
import { useUserToday } from "@/entities/profile/model/useProfile";
import { useNotifications } from "@/shared/lib/notifications/context";
import { Button } from "@/shared/ui/Button/ui/Button";
import { ErrorState } from "@/shared/ui/ErrorState/ui/ErrorState";
import { Loading } from "@/shared/ui/Loading/ui/Loading";

import { challengeErrorMessage } from "../model/challengeErrors";
import { playerColor } from "../model/playerColors";
import { shareChallengeLink } from "../model/shareChallenge";
import { useMyPlayer } from "../model/useMyPlayer";
import { PlayerAvatar } from "./ChallengeParts";
import styles from "./Challenges.module.scss";

const WEEKDAY = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const OPPONENT_FALLBACK = "#94a3b8";

function weekday(date: string): string {
  return WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? "";
}

/** Two bars per day: mine and the opponent's; days that have not come yet — a flat line */
export function ChallengeDays({
  challenge: c,
  today,
  myColor,
  theirColor,
}: {
  challenge: Challenge;
  today: string;
  myColor: string;
  theirColor: string;
}) {
  const max = Math.max(1, ...c.days.flatMap((d) => [d.mine ?? 0, d.theirs ?? 0]));
  const bar = (value: number | null, color: string) =>
    value === null ? (
      <span className={styles.dayBarFuture} />
    ) : (
      <span
        className={styles.dayBar}
        style={{ height: `${(value / max) * 100}%`, background: color }}
        title={formatScore(c.metric, value)}
      />
    );
  return (
    <div className={styles.daysRow} data-testid="challenge-days">
      {c.days.map((d) => (
        <div key={d.date} className={styles.dayCol}>
          <div className={styles.dayBars}>
            {bar(d.mine, myColor)}
            {bar(d.theirs, theirColor)}
          </div>
          <span className={[styles.dayLabel, d.date === today ? styles.dayToday : ""].join(" ")}>
            {weekday(d.date)}
          </span>
        </div>
      ))}
    </div>
  );
}

function statusText(c: Challenge, today: string, opponentName: string): string {
  if (c.status === "pending") {
    if (c.role === "opponent") return "Прими вызов — старт завтра";
    return c.opponent
      ? `Ждём ответа: ${opponentName}`
      : "Отправь ссылку — кто примет, станет соперником";
  }
  if (c.status === "active") {
    if (c.startDate && c.startDate > today) return "Начинается завтра";
    return daysLeftLabel(daysLeft(c.endDate, today));
  }
  if (c.status === "finished") {
    if (c.result === "win") return "Победа! Печать вызова твоя";
    if (c.result === "draw") return "Ничья! Силы равны";
    return `${opponentName} был сильнее на этот раз`;
  }
  if (c.status === "declined") return "Вызов отклонён";
  if (c.status === "expired") return "Никто не принял вызов за 3 дня";
  return "Вызов отменён";
}

/** /app/challenges/:id — the two characters face each other, the score, the days, the conditions */
export function ChallengeScreen() {
  const { id } = useParams();
  const { session } = useAppState();
  const { today } = useUserToday(session?.user?.id);
  const challenges = useMyChallenges();
  const me = useMyPlayer();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { notify } = useNotifications();
  const [busy, setBusy] = useState(false);

  if (challenges.isLoading) return <Loading label="Загружаем вызов…" />;
  const c = challenges.data?.find((x) => x.id === id);
  if (!c) {
    return (
      <div className={styles.screen}>
        <Link to="/app/league?section=challenges" className={styles.back}>
          <ChevronLeft size={16} aria-hidden="true" /> Вызовы
        </Link>
        <ErrorState
          title="Вызов не найден"
          description={
            challenges.isError
              ? "Проверь связь и попробуй ещё раз."
              : "Возможно, он давно завершён."
          }
        />
      </div>
    );
  }

  const opp = c.opponent;
  const opponentName = opp?.name ?? "Соперник";
  const myColor = playerColor(me, "#a78bfa");
  let theirColor = playerColor(opp, OPPONENT_FALLBACK);
  if (theirColor === myColor) theirColor = OPPONENT_FALLBACK;
  const notStarted = c.status === "active" && !!c.startDate && c.startDate > today;
  const showScore = (c.status === "active" && !notStarted) || c.status === "finished";
  const myClass = characterClasses.find((x) => x.id === me?.classId);
  const theirClass = characterClasses.find((x) => x.id === opp?.classId);

  async function run(action: () => Promise<unknown>, done: string, after?: (r: unknown) => void) {
    setBusy(true);
    try {
      const r = await action();
      notify(done, "success");
      await queryClient.invalidateQueries({ queryKey: challengeKeys.all });
      after?.(r);
    } catch (err) {
      notify(challengeErrorMessage(err), "error");
    }
    setBusy(false);
  }

  async function share() {
    if (!c?.inviteToken) return;
    const outcome = await shareChallengeLink({
      token: c.inviteToken,
      classId: me?.classId ?? null,
      metric: c.metric,
      skill: c.skill,
      durationDays: c.durationDays,
    });
    if (outcome === "copied") notify("Текст вызова со ссылкой скопирован", "success");
    if (outcome === "failed") notify("Не удалось скопировать ссылку", "error");
  }

  return (
    <div className={styles.screen} data-testid="challenge-screen" data-status={c.status}>
      <Link to="/app/league?section=challenges" className={styles.back}>
        <ChevronLeft size={16} aria-hidden="true" /> Вызовы
      </Link>

      <div
        className={styles.arena}
        style={
          {
            "--left-glow": `color-mix(in oklch, ${myColor} 30%, transparent)`,
            "--right-glow": opp
              ? `color-mix(in oklch, ${theirColor} 30%, transparent)`
              : "transparent",
          } as React.CSSProperties
        }
      >
        <div className={styles.fighter}>
          <PlayerAvatar player={me} size={104} />
          <p className={styles.fighterName}>{me?.name ?? "Ты"}</p>
          <p className={styles.fighterMeta}>
            {myClass ? `${myClass.name} · ` : ""}ур. {me?.level ?? 1}
          </p>
        </div>
        <div className={styles.bigScore} data-testid="challenge-score">
          {showScore ? (
            <>
              <span className={styles.bigScoreValue}>
                {formatScore(c.metric, c.myScore).replace(" ч", "")}
                <span className={styles.vsColon}> : </span>
                {formatScore(c.metric, c.theirScore).replace(" ч", "")}
              </span>
              <span className={styles.bigScoreUnit}>
                {c.metric === "skill_hours" ? "часов" : c.metric === "plan_days" ? "дней" : "очков"}
              </span>
            </>
          ) : (
            <span className={styles.bigScoreValue}>VS</span>
          )}
        </div>
        <div className={styles.fighter}>
          <PlayerAvatar player={opp} size={104} mirrored />
          <p className={styles.fighterName}>{opponentName}</p>
          <p className={styles.fighterMeta}>
            {opp
              ? `${theirClass ? `${theirClass.name} · ` : ""}ур. ${opp.level}`
              : "ждём по ссылке"}
          </p>
        </div>
      </div>

      <div className={styles.panel}>
        <p className={styles.panelTitle} data-testid="challenge-status">
          {statusText(c, today, opponentName)}
        </p>
        <p className={styles.panelText}>
          {conditionText(c.metric, c.skill, c.durationDays)}. {METRIC_HINTS[c.metric]}
        </p>
        {c.startDate && c.endDate && (
          <p className={styles.panelText}>
            {formatDate(c.startDate)} — {formatDate(c.endDate)}
          </p>
        )}
      </div>

      {c.days.length > 0 && !notStarted && (
        <div className={styles.panel}>
          <ChallengeDays challenge={c} today={today} myColor={myColor} theirColor={theirColor} />
          <div className={styles.legend}>
            <span>
              <i style={{ background: myColor }} /> {me?.name ?? "Ты"}
            </span>
            <span>
              <i style={{ background: theirColor }} /> {opponentName}
            </span>
          </div>
        </div>
      )}

      <div className={styles.buttons}>
        {c.status === "pending" && c.role === "opponent" && (
          <>
            <Button
              disabled={busy}
              onClick={() =>
                void run(() => challengeRepository.acceptById(c.id), "Вызов принят! Старт завтра")
              }
              data-testid="challenge-accept"
            >
              Принять
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => void run(() => challengeRepository.decline(c.id), "Вызов отклонён")}
            >
              Отклонить
            </Button>
          </>
        )}
        {c.status === "pending" && c.role === "creator" && (
          <>
            {!opp && c.inviteToken && (
              <Button
                variant="secondary"
                onClick={() => void share()}
                data-testid="challenge-share"
              >
                Поделиться ссылкой
              </Button>
            )}
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => void run(() => challengeRepository.cancel(c.id), "Вызов отменён")}
            >
              Отменить
            </Button>
          </>
        )}
        {c.status === "finished" && c.isFriend && (
          <Button
            disabled={busy}
            onClick={() =>
              void run(
                () => challengeRepository.rematch(c.id),
                `Реванш отправлен: ${opponentName}`,
                (r) => navigate(`/app/challenges/${(r as { id: string }).id}`),
              )
            }
            data-testid="challenge-rematch"
          >
            Реванш
          </Button>
        )}
      </div>
    </div>
  );
}

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}
