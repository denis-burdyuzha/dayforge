import { RELIC_NAMES, RELIC_TIERS } from "@/entities/character/model/relics";
import { Relic } from "@/entities/character/ui/Relic";
import { SKILL_ICON_OPTIONS } from "@/shared/config/skillIcons";

import styles from "./AvatarPlaygroundPage.module.scss";

const RELIC_SAMPLES = [
  { name: "Английский", attr: "intelligence", icon: "languages" },
  { name: "Зал", attr: "strength", icon: "sport" },
  { name: "Рисование", attr: "creativity", icon: "drawing" },
] as const;

/** Playground: every skill icon (key + Russian name) and a relic of every tier, for a visual check */
export function SkillIconGallery() {
  return (
    <section className={styles.section} data-testid="skill-icon-gallery">
      <h3>Иконки навыков · {SKILL_ICON_OPTIONS.length}</h3>
      <ul className={styles.iconGrid}>
        {SKILL_ICON_OPTIONS.map(({ key, label, Icon }) => (
          <li key={key} className={styles.iconCell} data-testid="gallery-icon">
            <Icon size={22} aria-hidden="true" />
            <span className={styles.iconKey}>{key}</span>
            <span className={styles.iconLabel}>{label}</span>
          </li>
        ))}
      </ul>

      <h3 style={{ marginTop: 16 }}>Реликвии: нет · I–IV (IV — мифическая)</h3>
      {RELIC_SAMPLES.map((s) => (
        <div key={s.name} className={styles.relicRow}>
          <span className={styles.relicName}>{s.name}</span>
          <Relic tier={0} skillName={s.name} primaryAttribute={s.attr} iconKey={s.icon} size={40} />
          {RELIC_TIERS.map((t) => (
            <span key={t} title={RELIC_NAMES[t].name}>
              <Relic
                tier={t}
                skillName={s.name}
                primaryAttribute={s.attr}
                iconKey={s.icon}
                size={40}
              />
            </span>
          ))}
        </div>
      ))}
    </section>
  );
}
