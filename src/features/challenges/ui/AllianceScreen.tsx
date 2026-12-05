import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { useAppState } from "@/entities/auth/model/useAppState";
import {
  type Alliance,
  allianceGoalText,
  challengeKeys,
  challengeRepository,
  daysLeft,
  daysLeftLabel,
  formatHours,
  isAllianceInvite,
  lateJoinLabel,
  useMyAlliances,
} from "@/entities/challenge";
import { useUserToday } from "@/entities/profile/model/useProfile";
import { useNotifications } from "@/shared/lib/notifications/context";
import { Button } from "@/shared/ui/Button/ui/Button";
import { ErrorState } from "@/shared/ui/ErrorState/ui/ErrorState";
import { Loading } from "@/shared/ui/Loading/ui/Loading";

import { challengeErrorMessage } from "../model/challengeErrors";
import { memberColors } from "../model/playerColors";
import { AllianceBar, PlayerAvatar } from "./ChallengeParts";
import styles from "./Challenges.module.scss";

const MEMBER_STATUS: Record<string, string> = {
  invited: "ждём ответа",
  joined: "в союзе",
  declined: "не присоединится",
};

function statusText(a: Alliance, today: string): string {
  if (a.status === "forming") {
    return a.myStatus === "invited"
      ? "Тебя зовут в союз — старт завтра после ответа"
      : "Союз стартует завтра, как только присоединится хотя бы один друг";
  }
  if (a.status === "active") {
    if (isAllianceInvite(a)) {
      return `Союз уже идёт — ты ещё можешь вступить (${a.joinDaysLeft} дн.); часы считаются со дня вступления`;
    }
    if (a.startDate && a.startDate > today) return "Начинается завтра";
    return daysLeftLabel(daysLeft(a.endDate, today));
  }
  if (a.status === "succeeded") return "Цель достигнута! Печать союза у каждого";
  if (a.status === "failed") {
    return `Не дотянули ${formatHours(Math.max(0, a.targetHours - a.total))} ч — в следующий раз получится`;
  }
  return "Союз распался";
}

/** /app/alliances/:id — the common progress bar, the members with their hours, days left */
export function AllianceScreen() {
  const { id } = useParams();
  const { session } = useAppState();
  const { today } = useUserToday(session?.user?.id);
  const alliances = useMyAlliances();
  const queryClient = useQueryClient();
  const { notify } = useNotifications();
  const [busy, setBusy] = useState(false);

  if (alliances.isLoading) return <Loading label="Загружаем союз…" />;
  const a = alliances.data?.find((x) => x.id === id);
  if (!a) {
    return (
      <div className={styles.screen}>
        <Link to="/app/rivals?section=challenges" className={styles.back}>
          <ChevronLeft size={16} aria-hidden="true" /> Вызовы
        </Link>
        <ErrorState
          title="Союз не найден"
          description={
            alliances.isError ? "Проверь связь и попробуй ещё раз." : "Возможно, он давно завершён."
          }
        />
      </div>
    );
  }

  const joined = a.members.filter((m) => m.status === "joined");
  const colors = memberColors(joined);
  const listed = [...joined, ...a.members.filter((m) => m.status !== "joined")];
  const started = a.status !== "forming" && !(a.startDate && a.startDate > today);

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await action();
      notify(done, "success");
    } catch (err) {
      notify(challengeErrorMessage(err), "error");
    }
    await queryClient.invalidateQueries({ queryKey: challengeKeys.all });
    setBusy(false);
  }

  return (
    <div className={styles.screen} data-testid="alliance-screen" data-status={a.status}>
      <Link to="/app/rivals?section=challenges" className={styles.back}>
        <ChevronLeft size={16} aria-hidden="true" /> Вызовы
      </Link>

      <div className={styles.panel}>
        <p className={styles.panelTitle}>{a.title}</p>
        <div className={styles.progressHead}>
          <span className={styles.progressValue} data-testid="alliance-total">
            {formatHours(a.total)} / {formatHours(a.targetHours)} ч
          </span>
          <span className={styles.panelText}>{allianceGoalText(a)}</span>
        </div>
        <AllianceBar alliance={a} tall />
        <p className={styles.panelText} data-testid="alliance-status">
          {statusText(a, today)}
        </p>
      </div>

      <div className={styles.panel}>
        <p className={styles.panelTitle}>Участники</p>
        {listed.map((m) => {
          const i = joined.indexOf(m);
          return (
            <div key={m.userId} className={styles.memberRow} data-testid="alliance-member">
              <span
                className={styles.memberDot}
                style={{ background: i >= 0 ? colors[i] : "var(--color-border)" }}
              />
              <PlayerAvatar player={m} size={40} />
              <span className={styles.optionText}>
                <span className={styles.optionTitle}>
                  {m.name}
                  {m.isMe ? " (ты)" : ""}
                </span>
                <span className={styles.optionHint}>
                  {m.isCreator ? "создатель союза · " : ""}
                  {m.status === "invited" && a.status === "active" && m.joinDaysLeft > 0
                    ? lateJoinLabel(m.joinDaysLeft)
                    : MEMBER_STATUS[m.status]}
                </span>
              </span>
              {m.status === "joined" && started && (
                <span className={styles.memberHours}>{formatHours(m.contribution)} ч</span>
              )}
            </div>
          );
        })}
      </div>

      <div className={styles.buttons}>
        {isAllianceInvite(a) && (
          <>
            <Button
              disabled={busy}
              onClick={() => void run(() => challengeRepository.joinAlliance(a.id), "Ты в союзе!")}
              data-testid="alliance-join"
            >
              Вступить
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void run(() => challengeRepository.declineAlliance(a.id), "Приглашение отклонено")
              }
            >
              Отказаться
            </Button>
          </>
        )}
        {a.myStatus === "joined" && a.status === "forming" && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void run(
                () => challengeRepository.leaveAlliance(a.id),
                a.isCreator ? "Союз распущен" : "Ты больше не в союзе",
              )
            }
            data-testid="alliance-leave"
          >
            {a.isCreator ? "Распустить союз" : "Выйти из союза"}
          </Button>
        )}
      </div>
    </div>
  );
}
