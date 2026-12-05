import { useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState } from "react";

import { ATTRIBUTE_COLORS, isAttributeKey } from "@/entities/character/model/aspect";
import type { AvatarParams } from "@/entities/character/model/avatarTypes";
import type { Relic } from "@/entities/character/model/relics";
import type { SkillView } from "@/entities/character/model/skillPresentation";
import { type ImpactHandle, ImpactLayer, impactVibrate, shakeElement } from "@/shared/ui/impact";

import { useAvatarAssetStatus } from "../model/useAvatarAssetStatus";
import { useShowcaseTimeline } from "../model/useShowcaseTimeline";
import styles from "./Showcase.module.scss";
import { ShowcaseScene } from "./ShowcaseScene";

export interface ShowcaseStageProps {
  name: string;
  classLabel: string | null;
  /** stable (memoised) — the reveal re-renders the scene ~12 times, the avatar must not redraw */
  avatarParams: AvatarParams;
  titleSkill: SkillView | null;
  /** false — the title plate tooltip shows no level / form (someone else's character: not shared) */
  titleDetails?: boolean;
  relics: readonly Relic[];
  stats: readonly string[];
  /** the aspect colour, null — none */
  aspectColor: string | null;
}

/**
 * The showcase reveal (~3 s) with its impacts: the character slams in, runes, sigil, relics, name. A tap on the
 * character replays it. Cold start: the creature's polygons must be loaded first (else the hit lands on an empty
 * canvas); not loaded in 3 s → the final frame without the reveal. Used by /app/showcase and /c/:handle.
 */
export function ShowcaseStage({
  name,
  classLabel,
  avatarParams,
  titleSkill,
  titleDetails = true,
  relics,
  stats,
  aspectColor,
}: ShowcaseStageProps) {
  const reduce = useReducedMotion() ?? false;
  const [runKey, setRunKey] = useState(0);
  const impact = useRef<ImpactHandle>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const effectColor = aspectColor ?? "#ffffff";
  const assetStatus = useAvatarAssetStatus(
    avatarParams.evolution.classArchetype ?? null,
    avatarParams.evolution.level ?? 1,
  );
  const noReveal = reduce || assetStatus === "failed";
  const frame = useShowcaseTimeline(runKey, noReveal, assetStatus === "ready");

  const centerOf = (el: Element | null | undefined) => {
    const r = el?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  };

  // THE HIT (0.4 s): flash + shockwave + 32 particles from the character + shake + vibration
  useEffect(() => {
    if (!frame.colored || noReveal) return;
    const c = centerOf(sceneRef.current?.querySelector('[data-testid="showcase-avatar-body"]'));
    if (!c) return;
    impact.current?.flash(effectColor, 0.7);
    impact.current?.shockwave(c.x, c.y, effectColor, 240);
    impact.current?.burst(c.x, c.y, { count: 32, colors: [effectColor, "#ffffff", effectColor] });
    shakeElement(sceneRef.current, 8);
    impactVibrate();
  }, [frame.colored, noReveal, effectColor]);

  // every rune: 8 particles at the rune when its slam lands; the last one — a small shake
  useEffect(() => {
    if (frame.litRunes === 0 || noReveal) return;
    const n = frame.litRunes;
    const timer = window.setTimeout(() => {
      const spokes = sceneRef.current?.querySelectorAll<HTMLElement>("[data-spoke]");
      const spoke = spokes?.[n - 1];
      const c = centerOf(spoke?.querySelector("button"));
      const attr = spoke?.dataset.spoke ?? "";
      if (c) {
        impact.current?.burst(c.x, c.y, {
          count: 8,
          colors: [isAttributeKey(attr) ? ATTRIBUTE_COLORS[attr] : "#ffffff", "#ffffff"],
          minDistance: 40,
          maxDistance: 90,
        });
      }
      if (n === 7) shakeElement(sceneRef.current, 4);
    }, 120); // the slam (220 ms) lands at ~55 %
    return () => window.clearTimeout(timer);
  }, [frame.litRunes, noReveal]);

  // the sigil opens with a shockwave from the centre
  useEffect(() => {
    if (!frame.sigil || noReveal) return;
    const c = centerOf(sceneRef.current?.querySelector('[data-testid="attribute-rune-ring"]'));
    if (c) impact.current?.shockwave(c.x, c.y, effectColor, 200);
  }, [frame.sigil, noReveal, effectColor]);

  return (
    <>
      {assetStatus === "loading" ? (
        <div
          className={styles.coldStart}
          data-testid="showcase-cold-start"
          aria-label="Загрузка персонажа"
        >
          <span className={styles.coldPulse} aria-hidden="true" />
        </div>
      ) : (
        <div ref={sceneRef} className={styles.sceneWrap}>
          <ShowcaseScene
            name={name}
            className={classLabel}
            avatarParams={avatarParams}
            titleSkill={titleSkill}
            titleDetails={titleDetails}
            relics={relics}
            stats={stats}
            frame={frame}
            ringSize={Math.min(340, Math.round(window.innerWidth * 0.86))}
            relicSize={40}
            onAvatarClick={() => setRunKey((k) => k + 1)}
            runKey={runKey}
            accentColor={aspectColor}
            still={assetStatus === "failed"}
          />
        </div>
      )}
      <ImpactLayer ref={impact} />
    </>
  );
}
