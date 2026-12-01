import type { CSSProperties } from "react";

/** The showcase / share-card background: a soft radial glow of the aspect colour; no aspect — neutral dark with a white glow */
export function aspectBackground(aspectColor: string | null): CSSProperties {
  const glow = aspectColor ?? "#ffffff";
  const strength = aspectColor ? 42 : 16;
  return {
    background: `radial-gradient(120% 75% at 50% 34%, color-mix(in oklch, ${glow} ${strength}%, transparent) 0%, color-mix(in oklch, ${glow} ${Math.round(strength / 3)}%, transparent) 42%, transparent 72%), #0a0b11`,
  };
}
