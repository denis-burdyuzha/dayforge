import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { useAppState } from "@/entities/auth/model/useAppState";
import {
  type ChallengeInvite,
  challengeKeys,
  challengeRepository,
  conditionText,
  METRIC_HINTS,
} from "@/entities/challenge";
import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import { characterClasses } from "@/entities/character/model/classes";
import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";
import { friendsKeys } from "@/features/friends/model/useFriends";
import { useNotifications } from "@/shared/lib/notifications/context";
import { Button } from "@/shared/ui/Button/ui/Button";
import { LoadingScreen } from "@/shared/ui/LoadingScreen/LoadingScreen";

import { challengeErrorMessage } from "../model/challengeErrors";
import { parseChallengeToken, savePendingChallengeToken } from "../model/pendingChallenge";
import styles from "./Challenges.module.scss";

/**
 * /challenge/:token — public. Shows only what get_challenge_invite returns: the creator's name, class, level, tier and
 * the conditions (no attributes → no aspect, no runes).
 * «Принять вызов»: signed in with a character → accept and open the challenge; otherwise → remember the token
 * (accepted after onboarding / sign-in by useClaimPendingChallenge) and go to onboarding.
 */
export function ChallengeInvitePage() {
  const { token: raw = "" } = useParams();
  const token = parseChallengeToken(raw);
  const { appState } = useAppState();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useNotifications();
  const [busy, setBusy] = useState(false);

  const invite = useQuery({
    queryKey: challengeKeys.invite(token ?? ""),
    queryFn: () => challengeRepository.getInvite(token!),
    enabled: token !== null,
    retry: 1,
  });

  if (appState === "loading" || (token && invite.isLoading)) return <LoadingScreen />;

  const data = invite.data ?? null;
  const ready = appState === "ready";

  async function accept() {
    if (!token) return;
    if (!ready) {
      savePendingChallengeToken(token);
      navigate("/onboarding");
      return;
    }
    setBusy(true);
    try {
      const c = await challengeRepository.acceptByToken(token);
      void queryClient.invalidateQueries({ queryKey: challengeKeys.all });
      void queryClient.invalidateQueries({ queryKey: friendsKeys.all });
      notify("Вызов принят!", "success");
      navigate(`/app/challenges/${c.id}`, { replace: true });
    } catch (err) {
      notify(challengeErrorMessage(err), "error");
      void invite.refetch();
    }
    setBusy(false);
  }

  return (
    <main className={styles.invitePage}>
      <div
        className={styles.inviteCard}
        data-testid="challenge-invite"
        data-status={data?.status ?? "none"}
      >
        <p className={styles.logo}>DAYFORGE</p>
        {data && data.status === "pending" ? (
          <PendingInvite
            invite={data}
            busy={busy}
            signedOut={appState === "unauthenticated"}
            onAccept={() => void accept()}
            onLogin={() => token && savePendingChallengeToken(token)}
          />
        ) : (
          <>
            <h1 className={styles.inviteTitle} data-testid="challenge-invite-title">
              {invite.isError ? "Не удалось открыть вызов" : deadTitle(data)}
            </h1>
            <p className={styles.panelText}>
              {invite.isError
                ? "Проверь связь и открой ссылку ещё раз."
                : data
                  ? "Попроси прислать новый вызов — или брось свой."
                  : "Ссылка устарела или в ней ошибка."}
            </p>
            <Button
              size="lg"
              fullWidth
              onClick={() => navigate(ready ? "/app/rivals?section=challenges" : "/")}
            >
              {ready ? "К вызовам" : "На главную"}
            </Button>
          </>
        )}
      </div>
    </main>
  );
}

function deadTitle(invite: ChallengeInvite | null): string {
  if (!invite) return "Вызов недействителен";
  if (invite.status === "active" || invite.status === "finished") return "Этот вызов уже принят";
  if (invite.status === "expired") return "Вызов истёк";
  return "Вызов отменён";
}

function PendingInvite({
  invite,
  busy,
  signedOut,
  onAccept,
  onLogin,
}: {
  invite: ChallengeInvite;
  busy: boolean;
  signedOut: boolean;
  onAccept: () => void;
  onLogin: () => void;
}) {
  const charClass = invite.creatorClass
    ? characterClasses.find((c) => c.id === invite.creatorClass)
    : null;
  return (
    <>
      <div data-testid="challenge-invite-avatar">
        <ModularAvatar params={creatorAvatar(invite)} size={150} />
      </div>
      <h1 className={styles.inviteTitle} data-testid="challenge-invite-title">
        {invite.creatorName} бросает тебе вызов
      </h1>
      <p className={styles.fighterMeta}>
        {charClass ? `${charClass.name} · ` : ""}
        {invite.creatorLevel} уровень
      </p>
      <p className={styles.phrase} data-testid="challenge-invite-conditions">
        {conditionText(invite.metric, invite.skill, invite.durationDays)}
      </p>
      <p className={styles.panelText}>
        {METRIC_HINTS[invite.metric]}. Старт — завтра после принятия. Вы станете друзьями.
      </p>
      <Button
        size="lg"
        fullWidth
        onClick={onAccept}
        disabled={busy}
        data-testid="challenge-invite-accept"
      >
        Принять вызов
      </Button>
      {signedOut && (
        <Link
          to="/login"
          className={styles.inviteLink}
          onClick={onLogin}
          data-testid="challenge-invite-login"
        >
          У меня уже есть аккаунт
        </Link>
      )}
    </>
  );
}

/** Class + level only (the tier follows the level); attributes are not public — no aspect */
function creatorAvatar(invite: ChallengeInvite) {
  return computeAvatarParams(
    {
      id: "challenge-invite",
      profileId: "challenge-invite",
      name: invite.creatorName,
      class: invite.creatorClass,
      level: invite.creatorLevel,
      totalXp: 0,
      createdAt: "",
    },
    [],
  );
}
