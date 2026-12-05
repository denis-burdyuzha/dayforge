import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ATTRIBUTE_COLORS, getAspect } from "@/entities/character/model/aspect";
import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import type { CharacterSkillWithStats } from "@/entities/character/model/characterSkillTypes";
import type { Character, CharacterAttribute } from "@/entities/character/model/characterTypes";
import { characterClasses } from "@/entities/character/model/classes";
import { type SkillRelicProgress, topRelics } from "@/entities/character/model/relics";
import { pickTitleSkill, toSkillView } from "@/entities/character/model/skillPresentation";
import { assetTierForLevel } from "@/entities/character/ui/ModularAvatar/tierFx";
import type { Profile } from "@/entities/profile/model/profileTypes";
import { profileQueryKey } from "@/entities/profile/model/useProfile";
import { serverNow } from "@/shared/lib/serverClock";
import { renderNodeImage } from "@/shared/lib/shareImage";

import { ogRepository } from "../api/ogRepository";
import { ogHash, ogNeedsRefresh } from "../model/ogHash";
import { OG_HEIGHT, OG_WIDTH, OgCharacterCard, OgInviteCard } from "./OgCards";

/** Start after the home screen settled (its reveal / data), not in the middle of it */
const START_DELAY_MS = 2500;
/**
 * One attempt per user and public-page state per page load: a failure retries on the next open, never in a loop;
 * turning the public page on in the same load is a new attempt
 */
const attempted = new Set<string>();

export interface OgImagesSyncProps {
  userId: string;
  profile: Profile | null | undefined;
  character: Character;
  attributes: readonly CharacterAttribute[];
  characterSkills: readonly CharacterSkillWithStats[];
  /** undefined — still loading (the relics are part of the image) */
  relicProgress: readonly SkillRelicProgress[] | undefined;
}

/**
 * Keeps the og images (character.png, invite.png) of the signed-in user fresh: when what they show changed (hash)
 * and the last upload is ≥ 24 h old, or there are none yet — renders them in the background, uploads them and calls
 * set_og_meta. character.png only while the public page is on (toggling it resets og_hash on the server → a fresh
 * render here). Errors are silent. Renders nothing visible.
 */
export function OgImagesSync({
  userId,
  profile,
  character,
  attributes,
  characterSkills,
  relicProgress,
}: OgImagesSyncProps) {
  const queryClient = useQueryClient();
  const [rendering, setRendering] = useState(false);
  const characterRef = useRef<HTMLDivElement>(null);
  const inviteRef = useRef<HTMLDivElement>(null);
  const withCharacter = Boolean(profile?.publicProfile);

  const view = useMemo(() => {
    const avatarParams = computeAvatarParams(character, [...attributes], [...characterSkills]);
    const aspect = getAspect(avatarParams.attributeValues);
    const charClass = characterClasses.find((c) => c.id === character.class);
    const titleSkill = pickTitleSkill(characterSkills.map((s) => toSkillView(s, attributes)));
    const relics = relicProgress ? topRelics([...relicProgress]) : [];
    const hash = ogHash({
      name: character.name,
      classId: character.class,
      level: character.level,
      tier: assetTierForLevel(character.level),
      aspect,
      relics: relics.map((r) => ({ skillName: r.skillName, tier: r.tier })),
      title: titleSkill ? `${titleSkill.rank} · ${titleSkill.name}` : null,
    });
    return {
      avatarParams,
      aspectColor: aspect ? ATTRIBUTE_COLORS[aspect] : null,
      classLabel: charClass ? `${charClass.avatarIcon} ${charClass.name}` : null,
      titleSkill,
      relics,
      hash,
    };
  }, [character, attributes, characterSkills, relicProgress]);

  // decide: data loaded, not tried yet, and the images are missing or stale
  useEffect(() => {
    if (!profile || relicProgress === undefined) return;
    const attempt = `${userId}:${profile.publicProfile ? "public" : "private"}`;
    if (attempted.has(attempt)) return;
    const need = ogNeedsRefresh({
      hash: view.hash,
      storedHash: profile.ogHash,
      updatedAt: profile.ogUpdatedAt,
      now: serverNow(),
    });
    if (!need) return;
    // marked when the timer fires, not here: a refetch (new profile / relics object) re-runs this effect and its
    // cleanup cancels the pending timer — marking early made that cancel final
    const timer = window.setTimeout(() => {
      attempted.add(attempt);
      setRendering(true);
    }, START_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [profile, relicProgress, userId, view.hash]);

  // render → upload → meta (the cards are mounted only for this)
  useEffect(() => {
    if (!rendering) return;
    let cancelled = false;
    (async () => {
      try {
        const size = { width: OG_WIDTH, height: OG_HEIGHT };
        const characterNode = characterRef.current;
        const inviteNode = inviteRef.current;
        if (!inviteNode || (withCharacter && !characterNode)) throw new Error("NO_NODE");
        const characterPng =
          withCharacter && characterNode ? await renderNodeImage(characterNode, size) : null;
        const invitePng = await renderNodeImage(inviteNode, size);
        if (cancelled) return;
        if (characterPng) await ogRepository.upload(userId, "character.png", characterPng);
        await ogRepository.upload(userId, "invite.png", invitePng);
        await ogRepository.setMeta(view.hash);
        void queryClient.invalidateQueries({ queryKey: profileQueryKey(userId) });
      } catch {
        // silent: the next open of the home screen tries again
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rendering, withCharacter, userId, view.hash, queryClient]);

  if (!rendering) return null;
  return createPortal(
    <>
      <OgCharacterCard
        ref={characterRef}
        name={character.name}
        classLabel={view.classLabel}
        level={character.level}
        avatarParams={view.avatarParams}
        titleSkill={view.titleSkill}
        relics={view.relics}
        aspectColor={view.aspectColor}
      />
      <OgInviteCard
        ref={inviteRef}
        name={character.name}
        avatarParams={view.avatarParams}
        aspectColor={view.aspectColor}
      />
    </>,
    document.body,
  );
}
