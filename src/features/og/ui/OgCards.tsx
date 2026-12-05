import { forwardRef, type ReactNode } from "react";

import type { AvatarParams } from "@/entities/character/model/avatarTypes";
import type { Relic as RelicData } from "@/entities/character/model/relics";
import type { SkillView } from "@/entities/character/model/skillPresentation";
import { AttributeRuneRing } from "@/entities/character/ui/AttributeRuneRing";
import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";
import { Relic } from "@/entities/character/ui/Relic";
import { SkillTitlePlate } from "@/entities/character/ui/SkillBadge";
import { aspectBackground } from "@/shared/lib/aspectBackground";

import styles from "./OgCards.module.scss";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

interface OgFrameProps {
  avatarParams: AvatarParams;
  aspectColor: string | null;
  testId: string;
  /** /dev/og: in the page flow instead of off screen */
  preview?: boolean | undefined;
  children: ReactNode;
}

/** 600×315 layout ×2 = 1200×630: the character with the rune ring and the sigil on the left, text on the right */
const OgFrame = forwardRef<HTMLDivElement, OgFrameProps>(function OgFrame(
  { avatarParams, aspectColor, testId, preview, children },
  ref,
) {
  return (
    <div
      ref={ref}
      className={[styles.card, preview ? styles.preview : ""].join(" ")}
      data-testid={testId}
      aria-hidden="true"
    >
      <div className={styles.stage} style={aspectBackground(aspectColor)}>
        <div className={styles.hero}>
          <AttributeRuneRing
            attributes={avatarParams.attributeValues}
            size={250}
            showAspectSigil
            still
          >
            <ModularAvatar params={avatarParams} size={140} />
          </AttributeRuneRing>
        </div>
        <div className={styles.side}>
          {children}
          <p className={styles.brand}>Dayforge</p>
        </div>
      </div>
    </div>
  );
});

/** A 20-letter name fits in two lines at 26px; shorter names get the big size */
const nameSize = (name: string) => (name.length > 12 ? 26 : 34);

export interface OgCharacterCardProps {
  name: string;
  classLabel: string | null;
  level: number;
  avatarParams: AvatarParams;
  titleSkill: SkillView | null;
  relics: readonly RelicData[];
  aspectColor: string | null;
  preview?: boolean;
}

/** character.png — the public page preview */
export const OgCharacterCard = forwardRef<HTMLDivElement, OgCharacterCardProps>(
  function OgCharacterCard(
    { name, classLabel, level, avatarParams, titleSkill, relics, aspectColor, preview },
    ref,
  ) {
    return (
      <OgFrame
        ref={ref}
        avatarParams={avatarParams}
        aspectColor={aspectColor}
        testId="og-character"
        preview={preview}
      >
        <div className={styles.text}>
          <h1 className={styles.name} style={{ fontSize: nameSize(name) }}>
            {name}
          </h1>
          <p className={styles.meta}>
            {classLabel ? `${classLabel} · ` : ""}
            {level} уровень
          </p>
          <SkillTitlePlate skill={titleSkill} className={styles.title} wrap details={false} />
          {relics.length > 0 && (
            <div className={styles.relics}>
              {relics.map((r) => (
                <Relic
                  key={r.skillId}
                  tier={r.tier}
                  skillName={r.skillName}
                  primaryAttribute={r.primaryAttribute}
                  iconKey={r.icon}
                  size={34}
                />
              ))}
            </div>
          )}
        </div>
      </OgFrame>
    );
  },
);

export interface OgInviteCardProps {
  name: string;
  avatarParams: AvatarParams;
  aspectColor: string | null;
  preview?: boolean;
}

/** invite.png — the preview of the invite and challenge links */
export const OgInviteCard = forwardRef<HTMLDivElement, OgInviteCardProps>(function OgInviteCard(
  { name, avatarParams, aspectColor, preview },
  ref,
) {
  return (
    <OgFrame
      ref={ref}
      avatarParams={avatarParams}
      aspectColor={aspectColor}
      testId="og-invite"
      preview={preview}
    >
      <div className={styles.text}>
        <h1 className={styles.name} style={{ fontSize: name.length > 12 ? 24 : 30 }}>
          {name} зовёт тебя в Dayforge
        </h1>
        <ul className={styles.benefits}>
          <li>План и итоги дня — текстом</li>
          <li>Персонаж растёт от реальных дел</li>
          <li>Лига и вызовы с друзьями</li>
        </ul>
      </div>
    </OgFrame>
  );
});
