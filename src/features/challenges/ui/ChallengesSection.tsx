import { useQueryClient } from "@tanstack/react-query";
import { Swords, Users } from "lucide-react";
import { useState } from "react";

import { useAppState } from "@/entities/auth/model/useAppState";
import {
  type Alliance,
  type Challenge,
  challengeKeys,
  challengeRepository,
  useMyAlliances,
  useMyChallenges,
} from "@/entities/challenge";
import { useUserToday } from "@/entities/profile/model/useProfile";
import { useNotifications } from "@/shared/lib/notifications/context";
import { Button } from "@/shared/ui/Button/ui/Button";
import { ErrorState } from "@/shared/ui/ErrorState/ui/ErrorState";
import { Loading } from "@/shared/ui/Loading/ui/Loading";

import { challengeErrorMessage } from "../model/challengeErrors";
import { shareChallengeLink } from "../model/shareChallenge";
import { useMyPlayer } from "../model/useMyPlayer";
import { AllianceCard, ChallengeCard } from "./ChallengeParts";
import styles from "./Challenges.module.scss";
import { CreateAllianceSheet } from "./CreateAllianceSheet";
import { CreateChallengeSheet } from "./CreateChallengeSheet";

/** «Вызовы»: incoming, running, alliances, finished; «Бросить вызов» and «Собрать союз» */
export function ChallengesSection() {
  const { session } = useAppState();
  const { today } = useUserToday(session?.user?.id);
  const challenges = useMyChallenges();
  const alliances = useMyAlliances();
  const me = useMyPlayer();
  const queryClient = useQueryClient();
  const { notify } = useNotifications();
  const [sheet, setSheet] = useState<"challenge" | "alliance" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function act(id: string, run: () => Promise<unknown>, done: string) {
    setBusy(id);
    try {
      await run();
      notify(done, "success");
    } catch (err) {
      notify(challengeErrorMessage(err), "error");
    }
    await queryClient.invalidateQueries({ queryKey: challengeKeys.all });
    setBusy(null);
  }

  async function share(c: Challenge) {
    if (!c.inviteToken) return;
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

  if (challenges.isLoading || alliances.isLoading) return <Loading label="Загружаем вызовы…" />;
  if (challenges.isError || alliances.isError) {
    return (
      <ErrorState
        title="Не удалось загрузить вызовы"
        description="Проверь связь и попробуй ещё раз."
        action={
          <Button
            variant="secondary"
            onClick={() => void queryClient.invalidateQueries({ queryKey: challengeKeys.all })}
          >
            Повторить
          </Button>
        }
      />
    );
  }

  const all = challenges.data ?? [];
  const allAlliances = alliances.data ?? [];
  const incoming = all.filter((c) => c.status === "pending" && c.role === "opponent");
  const invites = allAlliances.filter((a) => a.status === "forming" && a.myStatus === "invited");
  const running = all.filter(
    (c) => c.status === "active" || (c.status === "pending" && c.role === "creator"),
  );
  const myAlliances = allAlliances.filter(
    (a) => (a.status === "forming" || a.status === "active") && a.myStatus === "joined",
  );
  const finished: ({ kind: "c"; item: Challenge } | { kind: "a"; item: Alliance })[] = [
    ...all
      .filter((c) => ["finished", "declined", "expired"].includes(c.status))
      .map((item) => ({ kind: "c" as const, item, at: item.createdAt })),
    ...allAlliances
      .filter((a) => a.status === "succeeded" || a.status === "failed")
      .map((item) => ({ kind: "a" as const, item, at: item.endDate ?? item.createdAt })),
  ]
    .sort((x, y) => (x.at < y.at ? 1 : -1))
    .slice(0, 10);
  const nothing =
    incoming.length + invites.length + running.length + myAlliances.length + finished.length === 0;

  return (
    <div className={styles.section} data-testid="challenges-section">
      <div className={styles.actionsRow}>
        <Button onClick={() => setSheet("challenge")} data-testid="open-create-challenge">
          <Swords size={16} aria-hidden="true" /> Бросить вызов
        </Button>
        <Button
          variant="secondary"
          onClick={() => setSheet("alliance")}
          data-testid="open-create-alliance"
        >
          <Users size={16} aria-hidden="true" /> Собрать союз
        </Button>
      </div>

      {nothing && (
        <div className={styles.empty} data-testid="challenges-empty">
          <Swords size={32} aria-hidden="true" />
          <p>
            Брось вызов другу — кто больше часов навыка за неделю? Или соберите союз и идите к общей
            цели.
          </p>
        </div>
      )}

      {(incoming.length > 0 || invites.length > 0) && (
        <section className={styles.block} aria-label="Входящие">
          <h2 className={styles.blockTitle}>Входящие</h2>
          <ul className={styles.list} data-testid="challenges-incoming">
            {incoming.map((c) => (
              <ChallengeCard
                key={c.id}
                challenge={c}
                me={me}
                today={today}
                actions={
                  <>
                    <Button
                      size="sm"
                      disabled={busy === c.id}
                      onClick={() =>
                        void act(
                          c.id,
                          () => challengeRepository.acceptById(c.id),
                          "Вызов принят! Старт завтра",
                        )
                      }
                      data-testid="challenge-accept"
                    >
                      Принять
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === c.id}
                      onClick={() =>
                        void act(c.id, () => challengeRepository.decline(c.id), "Вызов отклонён")
                      }
                      data-testid="challenge-decline"
                    >
                      Отклонить
                    </Button>
                  </>
                }
              />
            ))}
            {invites.map((a) => (
              <AllianceCard
                key={a.id}
                alliance={a}
                today={today}
                actions={
                  <>
                    <Button
                      size="sm"
                      disabled={busy === a.id}
                      onClick={() =>
                        void act(a.id, () => challengeRepository.joinAlliance(a.id), "Ты в союзе!")
                      }
                      data-testid="alliance-join"
                    >
                      Вступить
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === a.id}
                      onClick={() =>
                        void act(
                          a.id,
                          () => challengeRepository.declineAlliance(a.id),
                          "Приглашение отклонено",
                        )
                      }
                      data-testid="alliance-decline"
                    >
                      Отказаться
                    </Button>
                  </>
                }
              />
            ))}
          </ul>
        </section>
      )}

      {running.length > 0 && (
        <section className={styles.block} aria-label="Идут сейчас">
          <h2 className={styles.blockTitle}>Идут сейчас</h2>
          <ul className={styles.list} data-testid="challenges-running">
            {running.map((c) => (
              <ChallengeCard
                key={c.id}
                challenge={c}
                me={me}
                today={today}
                actions={
                  c.status === "pending" ? (
                    <>
                      {!c.opponent && c.inviteToken && (
                        <Button size="sm" variant="secondary" onClick={() => void share(c)}>
                          Поделиться ссылкой
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy === c.id}
                        onClick={() =>
                          void act(c.id, () => challengeRepository.cancel(c.id), "Вызов отменён")
                        }
                      >
                        Отменить
                      </Button>
                    </>
                  ) : undefined
                }
              />
            ))}
          </ul>
        </section>
      )}

      {myAlliances.length > 0 && (
        <section className={styles.block} aria-label="Союзы">
          <h2 className={styles.blockTitle}>Союзы</h2>
          <ul className={styles.list} data-testid="challenges-alliances">
            {myAlliances.map((a) => (
              <AllianceCard key={a.id} alliance={a} today={today} />
            ))}
          </ul>
        </section>
      )}

      {finished.length > 0 && (
        <section className={styles.block} aria-label="Завершённые">
          <h2 className={styles.blockTitle}>Завершённые</h2>
          <ul className={styles.list} data-testid="challenges-finished">
            {finished.map((f) =>
              f.kind === "c" ? (
                <ChallengeCard key={f.item.id} challenge={f.item} me={me} today={today} />
              ) : (
                <AllianceCard key={f.item.id} alliance={f.item} today={today} />
              ),
            )}
          </ul>
        </section>
      )}

      <CreateChallengeSheet open={sheet === "challenge"} onClose={() => setSheet(null)} />
      <CreateAllianceSheet open={sheet === "alliance"} onClose={() => setSheet(null)} />
    </div>
  );
}
