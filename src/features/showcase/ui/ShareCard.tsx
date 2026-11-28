import { forwardRef } from "react";

import type { AvatarParams } from "@/entities/character/model/avatarTypes";
import type { Relic as RelicData } from "@/entities/character/model/relics";
import type { SkillView } from "@/entities/character/model/skillPresentation";

import { showcaseBackground } from "../model/showcaseBackground";
import { FINAL_FRAME } from "../model/useShowcaseTimeline";
import styles from "./ShareCard.module.scss";
import { ShowcaseScene } from "./ShowcaseScene";

export interface ShareCardProps {
  name: string;
  className: string | null;
  avatarParams: AvatarParams;
  titleSkill: SkillView | null;
  relics: readonly RelicData[];
  stats: readonly string[];
  aspectColor: string | null;
}

/**
 * The share image composition: a 360×640 layout scaled ×3 to 1080×1920 (vector art and text are drawn at the
 * final resolution, so nothing gets blurry). The final frame of the showcase, still.
 */
export const ShareCard = forwardRef<HTMLDivElement, ShareCardProps>(function ShareCard(
  { name, className, avatarParams, titleSkill, relics, stats, aspectColor },
  ref,
) {
  return (
    <div ref={ref} className={styles.card} data-testid="share-card" aria-hidden="true">
      <div className={styles.stage} style={showcaseBackground(aspectColor)}>
        <div className={styles.scene}>
          <ShowcaseScene
            name={name}
            className={className}
            avatarParams={avatarParams}
            titleSkill={titleSkill}
            relics={relics}
            stats={stats}
            frame={FINAL_FRAME}
            ringSize={280}
            relicSize={36}
            still
            wrapTitle
            // a 20-letter name in one or two balanced lines, not «…Далёких / Зе»
            nameSize={name.length > 14 ? 24 : 32}
          />
        </div>
        <footer className={styles.footer}>
          <p className={styles.brand}>Dayforge</p>
          <p className={styles.tagline}>Прокачивай себя по-настоящему</p>
        </footer>
      </div>
    </div>
  );
});
