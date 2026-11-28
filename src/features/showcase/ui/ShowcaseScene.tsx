import { motion } from "framer-motion";

import type { AvatarParams } from "@/entities/character/model/avatarTypes";
import type { Relic as RelicData } from "@/entities/character/model/relics";
import type { SkillView } from "@/entities/character/model/skillPresentation";
import { AttributeRuneRing } from "@/entities/character/ui/AttributeRuneRing";
import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";
import { Relic } from "@/entities/character/ui/Relic";
import { SkillTitlePlate } from "@/entities/character/ui/SkillBadge";

import type { ShowcaseFrame } from "../model/useShowcaseTimeline";
import styles from "./Showcase.module.scss";

export interface ShowcaseSceneProps {
  name: string;
  className: string | null;
  avatarParams: AvatarParams;
  titleSkill: SkillView | null;
  relics: readonly RelicData[];
  stats: readonly string[];
  frame: ShowcaseFrame;
  /** rune ring diameter, px */
  ringSize: number;
  /** relic size, px */
  relicSize: number;
  /** the share image: a still frame (no turning, floating, motion) */
  still?: boolean;
  /** long titles wrap (the share image) */
  wrapTitle?: boolean;
  /** name font size, px (default — the stylesheet's) */
  nameSize?: number;
  onAvatarClick?: () => void;
}

/** The character composition of the showcase: ring + sigil + avatar, relics, name, title, numbers */
export function ShowcaseScene({
  name,
  className,
  avatarParams,
  titleSkill,
  relics,
  stats,
  frame,
  ringSize,
  relicSize,
  still = false,
  wrapTitle = false,
  nameSize,
  onAvatarClick,
}: ShowcaseSceneProps) {
  const appear = (visible: boolean, delay = 0) =>
    still
      ? {}
      : {
          initial: false as const,
          animate: visible ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 },
          transition: { duration: 0.4, ease: "easeOut" as const, delay },
        };

  return (
    <div className={styles.scene} data-testid="showcase-scene">
      <AttributeRuneRing
        attributes={avatarParams.attributeValues}
        size={ringSize}
        showAspectSigil
        litRunes={frame.litRunes}
        sigilVisible={frame.sigil}
        still={still}
      >
        <button
          type="button"
          className={styles.avatarButton}
          onClick={onAvatarClick}
          tabIndex={onAvatarClick ? 0 : -1}
          aria-label={onAvatarClick ? "Повторить анимацию" : undefined}
          aria-hidden={onAvatarClick ? undefined : true}
          data-testid="showcase-avatar"
        >
          <span
            className={styles.avatar}
            data-colored={frame.colored ? "true" : "false"}
            style={{ opacity: frame.silhouette ? 1 : 0 }}
          >
            <ModularAvatar params={avatarParams} size={Math.round(ringSize * 0.56)} />
          </span>
        </button>
      </AttributeRuneRing>

      {relics.length > 0 && (
        <div className={styles.relics} data-testid="showcase-relics">
          {relics.map((r, i) => (
            <motion.span key={r.skillId} {...appear(frame.relics, i * 0.08)}>
              <Relic
                tier={r.tier}
                skillName={r.skillName}
                primaryAttribute={r.primaryAttribute}
                iconKey={r.icon}
                size={relicSize}
              />
            </motion.span>
          ))}
        </div>
      )}

      <motion.div className={styles.text} {...appear(frame.text)}>
        <h1
          className={styles.name}
          style={nameSize ? { fontSize: nameSize } : undefined}
          data-testid="showcase-name"
        >
          {name}
        </h1>
        {className && <p className={styles.className}>{className}</p>}
        <SkillTitlePlate skill={titleSkill} className={styles.title} wrap={wrapTitle} />
        <p className={styles.stats} data-testid="showcase-stats">
          {stats.join(" · ")}
        </p>
      </motion.div>
    </div>
  );
}
