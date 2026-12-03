import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";

import { challengeKeys, challengeRepository } from "@/entities/challenge";
import { friendsKeys } from "@/features/friends/model/useFriends";
import { useNotifications } from "@/shared/lib/notifications/context";

import { challengeErrorMessage, isFinalChallengeError } from "./challengeErrors";
import { clearPendingChallengeToken, readPendingChallengeToken } from "./pendingChallenge";

/**
 * A challenge link opened before sign-up / sign-in left its token in localStorage: once the app is ready (after
 * onboarding and on every entry) accept it, drop the token, say so and open the challenge. A network error keeps the
 * token for the next entry.
 */
export function useClaimPendingChallenge(enabled: boolean) {
  const { notify } = useNotifications();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const running = useRef(false);

  useEffect(() => {
    if (!enabled || running.current) return;
    const token = readPendingChallengeToken();
    if (!token) return;
    running.current = true;

    challengeRepository
      .acceptByToken(token)
      .then((c) => {
        clearPendingChallengeToken();
        void queryClient.invalidateQueries({ queryKey: challengeKeys.all });
        void queryClient.invalidateQueries({ queryKey: friendsKeys.all });
        notify("Вызов принят!", "success");
        navigate(`/app/challenges/${c.id}`);
      })
      .catch((err: unknown) => {
        if (isFinalChallengeError(err)) clearPendingChallengeToken();
        notify(`Вызов: ${challengeErrorMessage(err)}`, "error");
      })
      .finally(() => {
        running.current = false;
      });
  }, [enabled, notify, queryClient, navigate]);
}
