import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  type Alliance,
  type Challenge,
  challengeKeys,
  challengeRepository,
} from "@/entities/challenge";
import { useNotifications } from "@/shared/lib/notifications/context";

import { challengeErrorMessage } from "../model/challengeErrors";
import { useMyPlayer } from "../model/useMyPlayer";
import type { ChallengeResultItem } from "../model/useUnseenChallengeResult";
import { ChallengeResultScreen } from "./ChallengeResultScreen";

/**
 * The result of a challenge / an alliance, shown once on app open (after the league result, before the weekly review —
 * app/layouts/WeeklyGates). «Продолжить» marks it seen; «Реванш» creates the rematch (the server marks the old one
 * seen) and opens it.
 */
export function ChallengeResultGate({ item }: { item: ChallengeResultItem }) {
  const me = useMyPlayer();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { notify } = useNotifications();
  const [busy, setBusy] = useState(false);
  const id = item.kind === "challenge" ? item.challenge.id : item.alliance.id;

  function hideLocally() {
    if (item.kind === "challenge") {
      queryClient.setQueryData<Challenge[]>(challengeKeys.my(), (list) =>
        list?.map((x) => (x.id === id ? { ...x, resultSeen: true } : x)),
      );
    } else {
      queryClient.setQueryData<Alliance[]>(challengeKeys.alliances(), (list) =>
        list?.map((x) => (x.id === id ? { ...x, resultSeen: true } : x)),
      );
    }
  }

  async function onContinue() {
    setBusy(true);
    try {
      if (item.kind === "challenge") await challengeRepository.markSeen(id);
      else await challengeRepository.markAllianceSeen(id);
    } catch {
      notify("Не удалось сохранить — покажем итог ещё раз в следующий раз", "error");
    }
    hideLocally();
    void queryClient.invalidateQueries({ queryKey: challengeKeys.all });
    setBusy(false);
  }

  async function onRematch() {
    setBusy(true);
    try {
      const r = await challengeRepository.rematch(id);
      hideLocally();
      notify("Реванш отправлен!", "success");
      void queryClient.invalidateQueries({ queryKey: challengeKeys.all });
      navigate(`/app/challenges/${r.id}`);
    } catch (err) {
      notify(challengeErrorMessage(err), "error");
    }
    setBusy(false);
  }

  const canRematch = item.kind === "challenge" && item.challenge.isFriend;

  return (
    <ChallengeResultScreen
      key={id}
      item={item}
      me={me}
      onContinue={() => void onContinue()}
      {...(canRematch ? { onRematch: () => void onRematch() } : {})}
      busy={busy}
    />
  );
}
