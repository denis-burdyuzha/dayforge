import { useMemo } from "react";

import { ATTRIBUTE_COLORS, getAspect } from "@/entities/character/model/aspect";
import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import type { AvatarParams } from "@/entities/character/model/avatarTypes";
import { characterClasses } from "@/entities/character/model/classes";
import { formName } from "@/entities/character/model/formNames";
import { type Relic, topRelics } from "@/entities/character/model/relics";
import {
  pickTitleSkill,
  type SkillView,
  toSkillView,
} from "@/entities/character/model/skillPresentation";
import { useCharacterData } from "@/entities/character/model/useCharacterData";
import { useMyRelics } from "@/entities/character/model/useRelics";
import { useStreak } from "@/entities/character/model/useStreak";
import { assetTierForLevel } from "@/entities/character/ui/ModularAvatar/tierFx";

import { showcaseStats } from "./showcaseStats";

/** What the showcase (and its share image) shows of the signed-in user's character */
export interface ShowcaseView {
  name: string;
  classLabel: string | null;
  /** stable (memoised): the reveal re-renders the scene ~12 times, the avatar (~1700 polygons) must not redraw */
  avatarParams: AvatarParams;
  titleSkill: SkillView | null;
  relics: readonly Relic[];
  stats: readonly string[];
  aspectColor: string | null;
}

export function useShowcaseView(userId: string | undefined): {
  view: ShowcaseView | null;
  isLoading: boolean;
} {
  const { character, attributes, characterSkills, isLoading } = useCharacterData(userId);
  const { data: streak } = useStreak(userId);
  const { data: relicProgress } = useMyRelics(userId);
  const avatarParams = useMemo(
    () => (character ? computeAvatarParams(character, attributes, characterSkills) : null),
    [character, attributes, characterSkills],
  );

  if (!character || !avatarParams) return { view: null, isLoading };
  const aspect = getAspect(avatarParams.attributeValues);
  const charClass = characterClasses.find((c) => c.id === character.class);
  return {
    isLoading,
    view: {
      name: character.name,
      classLabel: charClass
        ? `${charClass.avatarIcon} ${charClass.name} · ${formName(charClass.id, assetTierForLevel(character.level))}`
        : null,
      avatarParams,
      titleSkill: pickTitleSkill(characterSkills.map((s) => toSkillView(s, attributes))),
      relics: relicProgress ? topRelics(relicProgress) : [],
      stats: showcaseStats({
        createdAt: character.createdAt,
        skillHours: characterSkills.map((s) => s.totalHours),
        streak: streak?.current ?? 0,
      }),
      aspectColor: aspect ? ATTRIBUTE_COLORS[aspect] : null,
    },
  };
}
