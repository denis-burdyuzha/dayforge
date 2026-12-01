import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useAppState } from "@/entities/auth/model/useAppState";
import { ATTRIBUTE_COLORS, getAspect } from "@/entities/character/model/aspect";
import { useCharacterData } from "@/entities/character/model/useCharacterData";
import { leagueKeys, leagueRepository, type LeagueResult } from "@/entities/league";
import { useNotifications } from "@/shared/lib/notifications/context";

import { LeagueResultScreen } from "./LeagueResultScreen";

/**
 * The result of a closed league week, shown once on app open (get_my_league_result ≠ null). «Продолжить» marks it
 * seen; the weekly review waits until this is done (app/layouts/WeeklyGates).
 */
export function LeagueResultGate({ result }: { result: LeagueResult }) {
  const { session } = useAppState();
  const { attributes } = useCharacterData(session?.user?.id);
  const queryClient = useQueryClient();
  const { notify } = useNotifications();
  const [busy, setBusy] = useState(false);

  const values: Record<string, number> = {};
  for (const a of attributes) values[a.code] = a.value;
  const aspect = getAspect(values);

  async function onContinue() {
    setBusy(true);
    try {
      await leagueRepository.markResultSeen(result.weekStart);
    } catch {
      notify("Не удалось сохранить — покажем итоги ещё раз в следующий раз", "error");
    }
    queryClient.setQueryData(leagueKeys.result(), null);
    void queryClient.invalidateQueries({ queryKey: leagueKeys.my() });
    void queryClient.invalidateQueries({ queryKey: leagueKeys.awards() });
    setBusy(false);
  }

  return (
    <LeagueResultScreen
      key={result.weekStart}
      result={result}
      aspectColor={aspect ? ATTRIBUTE_COLORS[aspect] : null}
      onContinue={() => void onContinue()}
      busy={busy}
    />
  );
}
