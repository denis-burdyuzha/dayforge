import { gainLines, type HoursGain } from "../../model/gainsTypes";
import { relicProgressText, type RelicTier } from "../../model/relics";
import { SKILL_FORM_DOT_COLOR, skillFormStatus } from "../../model/skillForm";
import type { SkillView } from "../../model/skillPresentation";
import type { AttributeKey } from "../../model/types";
import { AttributeRune } from "../AttributeRuneRing/AttributeRune";
import { Relic } from "../Relic/Relic";
import styles from "./SkillBadge.module.scss";
import { SkillIcon } from "./SkillIcon";

export interface SkillCardProps {
  skill: SkillView;
  /** current character attribute values — the small runes show the same state as in the ring */
  attributeValues: Partial<Record<AttributeKey, number>>;
  /** the skill's relic (get_my_relics); undefined — not loaded yet, nothing shown */
  relic?: { tier: 0 | RelicTier; hours: number } | undefined;
  /** hours of today / yesterday (get_recent_gains) */
  gain?: HoursGain | undefined;
  /** tap → the skill sheet (the card becomes a button) */
  onSelect?: ((skillId: string) => void) | undefined;
}

/** Skill row: icon in form ring (32px) · name · «ур. N · ранг» · «Форма N%» · runes of tied attributes */
export function SkillCard({ skill, attributeValues, relic, gain, onSelect }: SkillCardProps) {
  const form = skillFormStatus(skill.form);
  const interactive = onSelect
    ? {
        role: "button",
        tabIndex: 0,
        onClick: () => onSelect(skill.id),
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(skill.id);
          }
        },
      }
    : {};
  return (
    <div
      className={onSelect ? `${styles.card} ${styles.cardInteractive}` : styles.card}
      data-testid="skill-card"
      {...interactive}
    >
      <SkillIcon
        name={skill.name}
        primaryAttribute={skill.primaryAttribute}
        iconKey={skill.iconKey}
        form={skill.form}
        size={32}
        iconSize={20}
      />
      <div className={styles.cardBody}>
        <span className={styles.cardNameRow}>
          <span className={styles.cardName}>{skill.name}</span>
          {relic && (
            <Relic
              tier={relic.tier}
              skillName={skill.name}
              primaryAttribute={skill.primaryAttribute}
              iconKey={skill.iconKey}
              size={24}
            />
          )}
        </span>
        <span className={styles.cardMeta}>
          ур. {skill.level} · {skill.rank}
        </span>
        <span className={styles.cardForm} data-testid="skill-form-status">
          <span
            className={styles.formDot}
            style={{ background: SKILL_FORM_DOT_COLOR[form.tone] }}
            aria-hidden="true"
          />
          {form.label}
        </span>
        {gainLines(gain).length > 0 && (
          <span className={styles.cardGain} data-testid="skill-gain">
            {gainLines(gain).map((l) => (
              <span
                key={l.key}
                className={l.key === "today" ? styles.gainToday : styles.gainYesterday}
              >
                {l.text}
              </span>
            ))}
          </span>
        )}
        {relic && (
          <span className={styles.cardRelic} data-testid="skill-relic-progress">
            {relicProgressText(relic.hours, relic.tier)}
          </span>
        )}
      </div>
      {skill.attributes.length > 0 && (
        <div className={styles.cardRunes}>
          {skill.attributes.map((a) => (
            <AttributeRune key={a} attribute={a} value={attributeValues[a] ?? 1} size={16} />
          ))}
        </div>
      )}
    </div>
  );
}
