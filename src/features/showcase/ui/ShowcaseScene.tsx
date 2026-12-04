import { motion } from "framer-motion";
import { useMemo } from "react";

import type { AvatarParams } from "@/entities/character/model/avatarTypes";
import type { Relic as RelicData } from "@/entities/character/model/relics";
import type { SkillView } from "@/entities/character/model/skillPresentation";
import { AttributeRuneRing } from "@/entities/character/ui/AttributeRuneRing";
import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";
import { Relic } from "@/entities/character/ui/Relic";
import { SkillTitlePlate } from "@/entities/character/ui/SkillBadge";
import { SLAM_IN, SLAM_IN_TRANSITION } from "@/shared/ui/impact";

import type { ShowcaseFrame } from "../model/useShowcaseTimeline";
import styles from "./Showcase.module.scss";

export interface ShowcaseSceneProps {
  name: string;
  className: string | null;
  avatarParams: AvatarParams;
  titleSkill: SkillView | null;
  /** false — the title tooltip shows no level / form (someone else's character) */
  titleDetails?: boolean;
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
  /** a new value replays the reveal (remounts the animated parts) */
  runKey?: number;
  /** the aspect colour (the inner glow of the charging silhouette) */
  accentColor?: string | null;
  onAvatarClick?: () => void;
}

/** The character composition of the showcase: ring + sigil + avatar, relics, name, title, numbers */
export function ShowcaseScene({
  name,
  className,
  avatarParams,
  titleSkill,
  titleDetails = true,
  relics,
  stats,
  frame,
  ringSize,
  relicSize,
  still = false,
  wrapTitle = false,
  nameSize,
  runKey = 0,
  accentColor = null,
  onAvatarClick,
}: ShowcaseSceneProps) {
  const animated = !still;
  const avatarSize = Math.round(ringSize * 0.56);
  // the avatar element is memoised: timeline steps re-render the scene, the polygons stay as they are
  const avatar = useMemo(
    () => <ModularAvatar params={avatarParams} size={avatarSize} />,
    [avatarParams, avatarSize],
  );
  // a line rising from below (title, numbers): 80 ms apart after the name
  const rise = (visible: boolean, delay = 0) =>
    animated
      ? {
          initial: false as const,
          animate: visible ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 },
          transition: { duration: 0.3, ease: "easeOut" as const, delay },
        }
      : {};

  return (
    <div className={styles.scene} data-testid="showcase-scene">
      <AttributeRuneRing
        attributes={avatarParams.attributeValues}
        size={ringSize}
        showAspectSigil
        litRunes={frame.litRunes}
        sigilVisible={frame.sigil}
        still={still}
        revealAnimation={animated}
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
          {animated && (
            <motion.span
              key={`charge-${runKey}`}
              className={styles.charge}
              style={{
                background: `radial-gradient(circle, ${accentColor ?? "#ffffff"} 0%, transparent 62%)`,
              }}
              initial={{ opacity: 0, scale: 0.6 }}
              animate={frame.colored ? { opacity: 0, scale: 1.4 } : { opacity: 0.75, scale: 1 }}
              transition={{ duration: frame.colored ? 0.35 : 0.4, ease: "easeOut" }}
              aria-hidden="true"
            />
          )}
          <motion.span
            key={`avatar-${runKey}`}
            className={styles.avatar}
            data-colored={frame.colored ? "true" : "false"}
            style={{ opacity: frame.silhouette ? 1 : 0 }}
            {...(animated
              ? {
                  initial: { scale: 0.9 },
                  animate: frame.colored ? { scale: [1.35, 0.92, 1.04, 1] } : { scale: 1 },
                  transition: frame.colored
                    ? SLAM_IN_TRANSITION
                    : { duration: 0.4, ease: "easeOut" as const },
                }
              : {})}
            data-testid="showcase-avatar-body"
          >
            {avatar}
          </motion.span>
        </button>
      </AttributeRuneRing>

      {relics.length > 0 && (
        <div className={styles.relics} data-testid="showcase-relics">
          {relics.map((r, i) => (
            <motion.span
              key={`${r.skillId}-${runKey}`}
              className={[styles.relicSlot, animated && frame.relics ? styles.glint : ""].join(" ")}
              style={{ animationDelay: `${0.25 + i * 0.12}s` }}
              {...(animated
                ? {
                    initial: { opacity: 0, y: 70, scale: 0.6 },
                    animate: frame.relics
                      ? { opacity: 1, y: 0, scale: 1 }
                      : { opacity: 0, y: 70, scale: 0.6 },
                    transition: {
                      type: "spring" as const,
                      stiffness: 380,
                      damping: 13,
                      delay: frame.relics ? i * 0.12 : 0,
                    },
                  }
                : {})}
            >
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

      <div className={styles.text}>
        <motion.h1
          key={`name-${runKey}`}
          className={styles.name}
          style={nameSize ? { fontSize: nameSize } : {}}
          data-testid="showcase-name"
          {...(animated
            ? {
                initial: { opacity: 0, scale: 2.4 },
                animate: frame.text ? SLAM_IN : { opacity: 0, scale: 2.4 },
                transition: frame.text ? SLAM_IN_TRANSITION : { duration: 0 },
              }
            : {})}
        >
          {name}
        </motion.h1>
        {className && (
          <motion.p className={styles.className} {...rise(frame.text, 0.35)}>
            {className}
          </motion.p>
        )}
        <motion.div {...rise(frame.text, 0.43)}>
          <SkillTitlePlate
            skill={titleSkill}
            className={styles.title}
            wrap={wrapTitle}
            details={titleDetails}
          />
        </motion.div>
        <motion.p className={styles.stats} data-testid="showcase-stats" {...rise(frame.text, 0.51)}>
          {stats.join(" · ")}
        </motion.p>
      </div>
    </div>
  );
}
