import type { AvatarEvolutionStage } from "../../model/avatarTypes";
import { creatureTierAsset, getCreature } from "./creatures/creatureRegistry";
import { loadFoxTier } from "./creatures/fox/foxZones";
import type { CreatureTierData } from "./shared/creatureAssetTypes";
import { loadTier } from "./shared/tierAssetStore";
import { assetTierForLevel } from "./tierFx";

/**
 * Loads the polygon chunk of the avatar an archetype + level shows (avatarParams.evolution — the same choice and the
 * same cached promise as ModularAvatar), so a screen can wait for the creature before an animation starts.
 */
export async function loadAvatarAsset(
  archetype: AvatarEvolutionStage["classArchetype"],
  level: number,
): Promise<void> {
  const tier = assetTierForLevel(level);
  const creature = getCreature(archetype);
  if (!creature) {
    await loadFoxTier(tier);
    return;
  }
  const meta = creatureTierAsset(creature, tier);
  await loadTier<CreatureTierData>(meta.dataKey, meta.load);
}
