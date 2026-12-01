import { forwardRef } from "react";

import type { AvatarParams } from "@/entities/character/model/avatarTypes";
import { AttributeRuneRing } from "@/entities/character/ui/AttributeRuneRing";
import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";
import { aspectBackground } from "@/shared/lib/aspectBackground";

import { InviteBenefits } from "./InviteBenefits";
import styles from "./InviteCardImage.module.scss";

export interface InviteCardImageProps {
  name: string;
  code: string;
  avatarParams: AvatarParams;
  aspectColor: string | null;
}

/**
 * The invite card (1080×1350 PNG): a 360×450 layout scaled ×3 — the inviter's character with the rune ring,
 * «{Имя} зовёт тебя в Dayforge», three reasons, the code and DAYFORGE. Mounted off screen only while it is drawn.
 */
export const InviteCardImage = forwardRef<HTMLDivElement, InviteCardImageProps>(
  function InviteCardImage({ name, code, avatarParams, aspectColor }, ref) {
    return (
      <div ref={ref} className={styles.card} data-testid="invite-card-image" aria-hidden="true">
        <div className={styles.stage} style={aspectBackground(aspectColor)}>
          <div className={styles.hero}>
            <AttributeRuneRing
              attributes={avatarParams.attributeValues}
              size={170}
              showAspectSigil
              still
            >
              <ModularAvatar params={avatarParams} size={92} />
            </AttributeRuneRing>
          </div>
          <h1 className={styles.title} style={{ fontSize: name.length > 12 ? 20 : 24 }}>
            {name} зовёт тебя в Dayforge
          </h1>
          <InviteBenefits className={styles.benefits} />
          <footer className={styles.footer}>
            <p className={styles.code}>Код: {code}</p>
            <p className={styles.brand}>Dayforge</p>
          </footer>
        </div>
      </div>
    );
  },
);
