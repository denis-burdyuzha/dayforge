import { useEffect, useState } from "react";

import type { AvatarEvolutionStage } from "@/entities/character/model/avatarTypes";
import { loadAvatarAsset } from "@/entities/character/ui/ModularAvatar";

export type AvatarAssetStatus = "loading" | "ready" | "failed";

/** The showcase waits this long for the creature; then it shows the final frame without the reveal */
export const AVATAR_ASSET_TIMEOUT_MS = 3000;

/**
 * Whether the creature of the current tier is loaded (the reveal must not start over an empty canvas).
 * null archetype — nothing to load yet (the character is loading).
 */
export function useAvatarAssetStatus(
  archetype: AvatarEvolutionStage["classArchetype"] | null,
  level: number,
): AvatarAssetStatus {
  const key = archetype ? `${archetype}:${level}` : "";
  const [state, setState] = useState<{ key: string; status: AvatarAssetStatus }>({
    key: "",
    status: "loading",
  });

  useEffect(() => {
    if (!archetype) return;
    let settled = false;
    const done = (status: AvatarAssetStatus) => {
      if (settled) return;
      settled = true;
      setState({ key, status });
    };
    const timer = window.setTimeout(() => done("failed"), AVATAR_ASSET_TIMEOUT_MS);
    loadAvatarAsset(archetype, level).then(
      () => done("ready"),
      () => done("failed"),
    );
    return () => {
      settled = true;
      window.clearTimeout(timer);
    };
  }, [archetype, level, key]);

  return state.key === key ? state.status : "loading";
}
