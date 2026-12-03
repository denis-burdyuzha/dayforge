import { useMemo } from "react";

import { useAppState } from "@/entities/auth/model/useAppState";
import type { ChallengePlayer } from "@/entities/challenge";
import { useCharacterData } from "@/entities/character/model/useCharacterData";

/** Me in the same shape as the other players (mini avatar, name) */
export function useMyPlayer(): ChallengePlayer | null {
  const { session } = useAppState();
  const userId = session?.user?.id;
  const { character, attributes } = useCharacterData(userId);
  return useMemo(() => {
    if (!character || !userId) return null;
    const values: Record<string, number> = {};
    for (const a of attributes) values[a.code] = a.value;
    return {
      userId,
      name: character.name,
      classId: character.class,
      level: character.level,
      tier: 1,
      aspect: null,
      attributes: values,
    };
  }, [character, attributes, userId]);
}
